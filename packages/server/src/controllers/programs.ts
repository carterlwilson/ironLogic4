import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { Program } from '../models/Program.js';
import { User } from '../models/User.js';
import {
  ApiResponse,
  PaginatedResponse,
  CreateProgramSchema,
  UpdateProgramSchema,
  ProgramListParamsSchema,
  ProgramIdSchema,
  UserType
} from '@ironlogic4/shared';
import { buildGymScope } from '../utils/gymScope.js';
import { recordProgramAssigned, recordProgramWeek } from '../services/programHistory.js';

/**
 * Get all programs with pagination and filtering
 */
export const getAllPrograms = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = ProgramListParamsSchema.safeParse(req.query);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid query parameters',
        details: validation.error.errors,
      });
      return;
    }

    const { gymId, isActive, createdBy, search, page, limit } = validation.data;
    const skip = (page - 1) * limit;

    // Build query
    const query: any = {};

    // Gym filtering - required for owners, optional for admins
    Object.assign(query, buildGymScope(req.user!, gymId));

    // Filter by isActive
    if (isActive !== undefined) {
      query.isActive = isActive;
    }

    // Filter by createdBy
    if (createdBy) {
      query.createdBy = createdBy;
    }

    // Text search on name
    if (search) {
      query.name = { $regex: search, $options: 'i' };
    }

    // Get programs and total count
    const [programs, total] = await Promise.all([
      Program.find(query)
        .select('-blocks')
        .populate('gymId', 'name')
        .populate('createdBy', 'firstName lastName')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      Program.countDocuments(query),
    ]);

    const totalPages = Math.ceil(total / limit);

    const response: PaginatedResponse<any> = {
      success: true,
      data: programs.map(program => program.toJSON()),
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    };

    res.json(response);
  } catch (error) {
    console.error('Error fetching programs:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch programs',
    });
  }
};

/**
 * Get program by ID
 */
export const getProgramById = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = ProgramIdSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid program ID',
      });
      return;
    }

    const { id } = validation.data;

    // Build query with gym scoping for owners
    const query: any = { _id: id };
    Object.assign(query, buildGymScope(req.user!));

    const program = await Program.findOne(query)
      .populate('gymId', 'name')
      .populate('createdBy', 'firstName lastName');

    if (!program) {
      res.status(404).json({
        success: false,
        error: 'Program not found',
      });
      return;
    }

    const response: ApiResponse<any> = {
      success: true,
      data: program.toJSON(),
    };

    res.json(response);
  } catch (error) {
    console.error('Error fetching program:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch program',
    });
  }
};

/**
 * Create new program
 */
export const createProgram = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = CreateProgramSchema.safeParse(req.body);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid program data',
        details: validation.error.errors,
      });
      return;
    }

    const programData = validation.data;

    // Only admins can create programs outside their own gym
    if (req.user?.userType !== 'admin') {
      if (programData.gymId !== req.user?.gymId) {
        res.status(403).json({
          success: false,
          error: 'You can only create programs for your own gym',
        });
        return;
      }
    }

    const newProgram = new Program({
      ...programData,
      createdBy: req.user!.id,
      isActive: true,
      blocks: [],
    });

    const savedProgram = await newProgram.save();
    await savedProgram.populate('gymId', 'name');
    await savedProgram.populate('createdBy', 'firstName lastName');

    const response: ApiResponse<any> = {
      success: true,
      data: savedProgram.toJSON(),
      message: 'Program created successfully',
    };

    res.status(201).json(response);
  } catch (error) {
    console.error('Error creating program:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create program',
    });
  }
};

/**
 * Update program by ID
 */
export const updateProgram = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const paramsValidation = ProgramIdSchema.safeParse(req.params);
    const bodyValidation = UpdateProgramSchema.safeParse(req.body);

    if (!paramsValidation.success || !bodyValidation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid request data',
        details: [...(paramsValidation.error?.errors || []), ...(bodyValidation.error?.errors || [])],
      });
      return;
    }

    const { id } = paramsValidation.data;
    const updateData = bodyValidation.data;

    // Build query with gym scoping for owners
    const query: any = { _id: id };
    Object.assign(query, buildGymScope(req.user!));

    // If blocks are being updated, check if program has been started
    if (updateData.blocks) {
      const existingProgram = await Program.findOne(query);

      if (!existingProgram) {
        res.status(404).json({
          success: false,
          error: 'Program not found',
        });
        return;
      }
    }

    const updatedProgram = await Program.findOneAndUpdate(
      query,
      updateData,
      { new: true, runValidators: true }
    )
      .populate('gymId', 'name')
      .populate('createdBy', 'firstName lastName');

    if (!updatedProgram) {
      res.status(404).json({
        success: false,
        error: 'Program not found',
      });
      return;
    }

    const response: ApiResponse<any> = {
      success: true,
      data: updatedProgram.toJSON(),
      message: 'Program updated successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error updating program:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update program',
    });
  }
};

/**
 * Delete program by ID (soft delete - sets isActive to false)
 */
export const deleteProgram = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = ProgramIdSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid program ID',
      });
      return;
    }

    const { id } = validation.data;

    // Build query with gym scoping for owners
    const query: any = { _id: id };
    Object.assign(query, buildGymScope(req.user!));

    const program = await Program.findOneAndUpdate(
      query,
      { isActive: false },
      { new: true }
    );

    if (!program) {
      res.status(404).json({
        success: false,
        error: 'Program not found',
      });
      return;
    }

    const response: ApiResponse<null> = {
      success: true,
      message: 'Program deleted successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error deleting program:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete program',
    });
  }
};

/**
 * Assign a program to every client in the program's gym
 */
export const assignProgramToAllClients = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = ProgramIdSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid program ID',
      });
      return;
    }

    const { id } = validation.data;

    const query: any = { _id: id };
    Object.assign(query, buildGymScope(req.user!));

    const program = await Program.findOne(query);

    if (!program) {
      res.status(404).json({
        success: false,
        error: 'Program not found',
      });
      return;
    }

    if (!program.isActive) {
      res.status(400).json({
        success: false,
        error: 'Cannot assign an inactive program',
      });
      return;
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

    const clientQuery = { userType: UserType.CLIENT, gymId: program.gymId };
    const result = await User.updateMany(clientQuery, { programId: program.id });
    const clients = await User.find(clientQuery).select('_id');
    await recordProgramAssigned(clients.map(c => c.id), program.id, program.gymId);

    const response: ApiResponse<{ updatedCount: number }> = {
      success: true,
      data: { updatedCount: result.matchedCount },
      message: `Program assigned to ${result.matchedCount} client${result.matchedCount === 1 ? '' : 's'}`,
    };

    res.json(response);
  } catch (error) {
    console.error('Error assigning program to all clients:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to assign program to all clients',
    });
  }
};
