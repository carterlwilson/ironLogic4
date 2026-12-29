import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { User, UserDocument } from '../models/User.js';
import { Program } from '../models/Program.js';
import { Gym } from '../models/Gym.js';
import {
  UserType,
  ApiResponse,
  PaginatedResponse,
  CreateClientSchema,
  UpdateClientSchema,
  ClientListParamsSchema,
  ClientIdSchema,
  InviteClientSchema,
} from '@ironlogic4/shared';
import { generateRandomPassword } from '../utils/auth.js';
import { generateResetToken, hashResetToken } from '../utils/tokenGenerator.js';
import { sendInviteEmail } from '../utils/emailService.js';
import { buildGymScope } from '../utils/gymScope.js';
import { logUserDeletion } from '../utils/deletedUserLog.js';
import { removeClientScheduleAssignments } from '../utils/removeClientScheduleAssignments.js';
import { recordProgramAssigned, recordProgramUnassigned, recordProgramWeek } from '../services/programHistory.js';

async function applyProgramAssignment(
  client: UserDocument,
  programId: string,
  res: Response
): Promise<boolean> {
  const program = await Program.findById(programId);
  if (!program) {
    res.status(404).json({ success: false, error: 'Program not found' });
    return false;
  }
  if (program.gymId !== client.gymId) {
    res.status(400).json({ success: false, error: 'Program does not belong to this gym' });
    return false;
  }
  if (program.currentProgress.startedAt === null && program.blocks.length > 0) {
    program.currentProgress = {
      blockIndex: 0,
      weekIndex: 0,
      startedAt: new Date(),
      completedAt: null,
      lastAdvancedAt: null,
      totalWeeksCompleted: 0,
    };
    await program.save();
    await recordProgramWeek(program);
  }
  client.programId = programId;
  return true;
}

/**
 * Get all clients with pagination, search, and gym scoping
 */
export const getAllClients = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = ClientListParamsSchema.safeParse(req.query);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid query parameters',
        details: validation.error.errors,
      });
      return;
    }

    const { gymId, search, isTrial, page, limit } = validation.data;
    const skip = (page - 1) * limit;

    const query: any = { userType: UserType.CLIENT };

    // Gym scoping: owners and coaches can only see their gym's clients, admins can filter by gymId
    Object.assign(query, buildGymScope(req.user!, gymId));

    // Search by name or email
    if (search) {
      query.$or = [
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
      ];
    }

    // Clients created before trials existed have no isTrial field and count as members
    if (isTrial) {
      query.isTrial = isTrial === 'true' ? true : { $ne: true };
    }

    const [clients, total] = await Promise.all([
      User.find(query)
        .select('-password')
        .sort({ createdAt: -1, _id: 1 })
        .skip(skip)
        .limit(limit),
      User.countDocuments(query),
    ]);

    const totalPages = Math.ceil(total / limit);

    const response: PaginatedResponse<any> = {
      success: true,
      data: clients.map(client => client.toJSON()),
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    };

    res.json(response);
  } catch (error) {
    console.error('Error fetching clients:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch clients',
    });
  }
};

/**
 * Get a single client by ID
 */
export const getClientById = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = ClientIdSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid client ID',
      });
      return;
    }

    const { id } = validation.data;

    const client = await User.findById(id).select('-password').populate('programId');

    if (!client) {
      res.status(404).json({
        success: false,
        error: 'Client not found',
      });
      return;
    }

    // Verify client is actually a CLIENT user type
    if (client.userType !== UserType.CLIENT) {
      res.status(404).json({
        success: false,
        error: 'Client not found',
      });
      return;
    }

    // Gym scoping: owners and coaches can only access their gym's clients
    if ((req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) && client.gymId !== req.user.gymId) {
      res.status(403).json({
        success: false,
        error: 'Access denied. You can only access your own gym\'s clients.',
      });
      return;
    }

    const response: ApiResponse<any> = {
      success: true,
      data: client.toJSON(),
    };

    res.json(response);
  } catch (error) {
    console.error('Error fetching client:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch client',
    });
  }
};

/**
 * Create a new client
 */
export const createClient = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = CreateClientSchema.safeParse(req.body);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid client data',
        details: validation.error.errors,
      });
      return;
    }

    const { email, firstName, lastName, gymId, password, generatePassword, programId, isTrial } = validation.data;

    // Gym scoping: owners and coaches can only create clients for their gym
    if (req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) {
      if (gymId !== req.user.gymId) {
        res.status(403).json({
          success: false,
          error: 'You can only create clients for your own gym',
        });
        return;
      }
    }

    // Check if user with this email already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      res.status(409).json({
        success: false,
        error: 'A user with this email already exists',
      });
      return;
    }

    // If programId is provided, validate it exists and belongs to the same gym
    if (programId) {
      const program = await Program.findById(programId);

      if (!program) {
        res.status(404).json({
          success: false,
          error: 'Program not found',
        });
        return;
      }

      // Verify program belongs to the same gym as the client
      if (program.gymId !== gymId) {
        res.status(400).json({
          success: false,
          error: 'Program must belong to the same gym as the client',
        });
        return;
      }
    }

    // Password generation logic
    let finalPassword: string;
    if (generatePassword !== false) {
      finalPassword = generateRandomPassword(12);
    } else {
      if (!password) {
        res.status(400).json({
          success: false,
          error: 'Password is required when generatePassword is false',
        });
        return;
      }
      finalPassword = password;
    }

    // Create the client - ALWAYS set userType to CLIENT
    const newClient = new User({
      email,
      firstName,
      lastName,
      userType: UserType.CLIENT, // Never trust client input - always set to CLIENT
      gymId,
      password: finalPassword,
      isTrial,
      ...(programId && { programId }),
    });

    const savedClient = await newClient.save();
    if (programId) await recordProgramAssigned([savedClient.id], programId, gymId);

    // Populate program if it was assigned
    const populatedClient = programId
      ? await User.findById(savedClient._id).select('-password').populate('programId')
      : savedClient;

    // Return client data without password, but include generated password in response if applicable
    const clientData = populatedClient?.toJSON() || savedClient.toJSON();

    const response: ApiResponse<any> = {
      success: true,
      data: {
        ...clientData,
        ...(generatePassword !== false && { generatedPassword: finalPassword }),
      },
      message: 'Client created successfully',
    };

    res.status(201).json(response);
  } catch (error) {
    console.error('Error creating client:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create client',
    });
  }
};

/**
 * Update a client
 */
export const updateClient = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const paramsValidation = ClientIdSchema.safeParse(req.params);
    const bodyValidation = UpdateClientSchema.safeParse(req.body);

    if (!paramsValidation.success || !bodyValidation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid request data',
        details: [...(paramsValidation.error?.errors || []), ...(bodyValidation.error?.errors || [])],
      });
      return;
    }

    const { id } = paramsValidation.data;
    const validatedData = bodyValidation.data;

    const client = await User.findById(id);

    if (!client) {
      res.status(404).json({
        success: false,
        error: 'Client not found',
      });
      return;
    }

    // Verify client is actually a CLIENT user type
    if (client.userType !== UserType.CLIENT) {
      res.status(404).json({
        success: false,
        error: 'Client not found',
      });
      return;
    }

    // Gym scoping: owners and coaches can only update their gym's clients
    if ((req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) && client.gymId !== req.user.gymId) {
      res.status(403).json({
        success: false,
        error: 'Access denied. You can only update your own gym\'s clients.',
      });
      return;
    }

    // Check if email is being changed and if it's already taken
    if (validatedData.email && validatedData.email !== client.email) {
      const existingUser = await User.findOne({ email: validatedData.email });
      if (existingUser) {
        res.status(409).json({
          success: false,
          error: 'A user with this email already exists',
        });
        return;
      }
    }

    // Handle program assignment/unassignment if provided
    if (validatedData.programId !== undefined) {
      if (validatedData.programId === null || validatedData.programId === '') {
        // Unassign program — use $unset to avoid triggering full document validation
        await User.findByIdAndUpdate(id, { $unset: { programId: 1 } });
        await recordProgramUnassigned(id);
        client.programId = undefined;
      } else {
        // Validate and assign program
        const assigned = await applyProgramAssignment(client, validatedData.programId, res);
        if (!assigned) return;
        // Persist programId change without triggering full document validation on stale fields
        await User.findByIdAndUpdate(id, { programId: client.programId });
        await recordProgramAssigned([id], validatedData.programId, client.gymId!);
      }
    }

    // Field sanitization - strip protected fields
    const sanitizedUpdateData = {
      ...validatedData,
      userType: undefined, // Never allow changing user type
      gymId: undefined, // Never allow changing gym
      password: undefined, // Don't allow password change through this endpoint
      programId: undefined, // Handled separately above
      // Explicitly allow benchmark updates (they're already validated)
      currentBenchmarks: validatedData.currentBenchmarks,
      historicalBenchmarks: validatedData.historicalBenchmarks,
    };

    const updatedClient = await User.findByIdAndUpdate(
      id,
      sanitizedUpdateData,
      { new: true, runValidators: true }
    ).select('-password');

    const response: ApiResponse<any> = {
      success: true,
      data: updatedClient ? updatedClient.toJSON() : null,
      message: 'Client updated successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error updating client:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update client',
    });
  }
};

/**
 * Delete a client
 */
export const deleteClient = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = ClientIdSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid client ID',
      });
      return;
    }

    const { id } = validation.data;

    const client = await User.findById(id);

    if (!client) {
      res.status(404).json({
        success: false,
        error: 'Client not found',
      });
      return;
    }

    // Verify client is actually a CLIENT user type
    if (client.userType !== UserType.CLIENT) {
      res.status(404).json({
        success: false,
        error: 'Client not found',
      });
      return;
    }

    // Gym scoping: owners and coaches can only delete their gym's clients
    if ((req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) && client.gymId !== req.user.gymId) {
      res.status(403).json({
        success: false,
        error: 'Access denied. You can only delete your own gym\'s clients.',
      });
      return;
    }

    await User.findByIdAndDelete(id);
    await removeClientScheduleAssignments(id);
    await recordProgramUnassigned(id);
    void logUserDeletion(client, req.user, 'clients.deleteClient');

    const response: ApiResponse<null> = {
      success: true,
      message: 'Client deleted successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error deleting client:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete client',
    });
  }
};

/**
 * Assign a program to a client
 */
export const assignProgram = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = ClientIdSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid client ID',
      });
      return;
    }

    const { id } = validation.data;
    const { programId } = req.body;

    if (!programId) {
      res.status(400).json({
        success: false,
        error: 'Program ID is required',
      });
      return;
    }

    // Find the client
    const client = await User.findById(id);

    if (!client) {
      res.status(404).json({
        success: false,
        error: 'Client not found',
      });
      return;
    }

    // Verify client is actually a CLIENT user type
    if (client.userType !== UserType.CLIENT) {
      res.status(404).json({
        success: false,
        error: 'Client not found',
      });
      return;
    }

    // Gym scoping: owners and coaches can only assign programs to their gym's clients
    if ((req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) && client.gymId !== req.user.gymId) {
      res.status(403).json({
        success: false,
        error: 'Access denied. You can only assign programs to your own gym\'s clients.',
      });
      return;
    }

    const assigned = await applyProgramAssignment(client, programId, res);
    if (!assigned) return;
    await client.save();
    await recordProgramAssigned([id], programId, client.gymId!);

    // Return updated client with populated program
    const updatedClient = await User.findById(id).select('-password').populate('programId');

    const response: ApiResponse<any> = {
      success: true,
      data: updatedClient ? updatedClient.toJSON() : null,
      message: 'Program assigned successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error assigning program:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to assign program',
    });
  }
};

/**
 * Send an email invite to a new client
 */
export const sendClientInvite = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = InviteClientSchema.safeParse(req.body);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid invite data',
        details: validation.error.errors,
      });
      return;
    }

    const { email, programId, isTrial } = validation.data;
    const gymId = req.user?.gymId;

    if (!gymId) {
      res.status(403).json({
        success: false,
        error: 'You must be associated with a gym to send invites',
      });
      return;
    }

    // Look up gym name for the email
    const gym = await Gym.findById(gymId);
    if (!gym) {
      res.status(404).json({
        success: false,
        error: 'Gym not found',
      });
      return;
    }

    // If programId is provided, validate it exists and belongs to this gym
    if (programId) {
      const program = await Program.findById(programId);
      if (!program) {
        res.status(404).json({ success: false, error: 'Program not found' });
        return;
      }
      if (program.gymId?.toString() !== gymId.toString()) {
        res.status(403).json({ success: false, error: 'Program does not belong to your gym' });
        return;
      }
    }

    // Check if a user with this email already exists
    const existingUser = await User.findOne({ email }).select('+inviteToken +inviteTokenExpiry +inviteTokenUsed');

    if (existingUser && existingUser.status !== 'invited') {
      res.status(409).json({
        success: false,
        error: 'A user with this email already has an active account',
      });
      return;
    }

    // Generate a one-time invite token
    const rawToken = generateResetToken();
    const hashedToken = await hashResetToken(rawToken);
    const expiry = new Date();
    expiry.setDate(expiry.getDate() + 7); // 7-day expiry

    let user = existingUser;

    if (user && user.status === 'invited') {
      // Re-invite: regenerate token and update expiry
      user.inviteToken = hashedToken;
      user.inviteTokenExpiry = expiry;
      user.inviteTokenUsed = false;
      if (programId) user.programId = programId;
      if (isTrial !== undefined) user.isTrial = isTrial;
      await user.save();
      if (programId) await recordProgramAssigned([user.id], programId, gymId);
    } else {
      // Create a new pending user record
      user = new User({
        email,
        firstName: 'Pending',
        lastName: 'User',
        userType: UserType.CLIENT,
        gymId,
        status: 'invited',
        isTrial: isTrial ?? true,
        password: generateRandomPassword(16),
        inviteToken: hashedToken,
        inviteTokenExpiry: expiry,
        inviteTokenUsed: false,
        ...(programId && { programId }),
      });
      await user.save();
    }

    // Send the invite email
    try {
      await sendInviteEmail(email, undefined, gym.name, rawToken);
      console.log(`[INVITE] Invite email sent to: ${email}`);
    } catch (emailError) {
      // Clean up pending user if email fails and it was just created
      if (!existingUser) {
        await User.findByIdAndDelete(user!._id);
      }
      console.error('[INVITE] Failed to send invite email:', emailError);
      res.status(500).json({
        success: false,
        error: 'Failed to send invite email. Please try again later.',
      });
      return;
    }

    // Recorded only now because a new user is removed again when the email fails
    if (programId && !existingUser) await recordProgramAssigned([user.id], programId, gymId);

    res.status(200).json({
      success: true,
      message: `Invite sent to ${email}`,
    });
  } catch (error) {
    console.error('Error sending client invite:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to send invite',
    });
  }
};

/**
 * Unassign a program from a client
 */
export const unassignProgram = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = ClientIdSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid client ID',
      });
      return;
    }

    const { id } = validation.data;

    // Find the client
    const client = await User.findById(id);

    if (!client) {
      res.status(404).json({
        success: false,
        error: 'Client not found',
      });
      return;
    }

    // Verify client is actually a CLIENT user type
    if (client.userType !== UserType.CLIENT) {
      res.status(404).json({
        success: false,
        error: 'Client not found',
      });
      return;
    }

    // Gym scoping: owners and coaches can only unassign programs from their gym's clients
    if ((req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) && client.gymId !== req.user.gymId) {
      res.status(403).json({
        success: false,
        error: 'Access denied. You can only unassign programs from your own gym\'s clients.',
      });
      return;
    }

    // Unassign the program
    client.programId = undefined;
    await client.save();
    await recordProgramUnassigned(id);

    // Return updated client
    const updatedClient = await User.findById(id).select('-password');

    const response: ApiResponse<any> = {
      success: true,
      data: updatedClient ? updatedClient.toJSON() : null,
      message: 'Program unassigned successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error unassigning program:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to unassign program',
    });
  }
};