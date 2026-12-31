import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthenticatedRequest, isRegularCoach } from '../middleware/auth.js';
import { ScheduleTemplate, ScheduleTemplateDocument } from '../models/ScheduleTemplate.js';
import { ActiveSchedule } from '../models/ActiveSchedule.js';
import { User } from '../models/User.js';
import {
  ApiResponse,
  CreateScheduleTemplateSchema,
  UpdateScheduleTemplateSchema,
  AddTimeslotClientSchema,
  AddTemplateTimeslotSchema,
  UpdateTemplateTimeslotSchema,
  UserType,
} from '@ironlogic4/shared';
import { IdParamSchema } from '@ironlogic4/shared/schemas/api';
import { buildGymScope } from '../utils/gymScope.js';
import { validateCoachIds } from '../utils/validateCoachIds.js';
import { validateClientId } from '../utils/validateClientId.js';
import { z } from 'zod';

const TimeslotParamSchema = z.object({
  id: z.string().min(1),
  timeslotId: z.string().min(1),
});

const TimeslotClientParamSchema = z.object({
  id: z.string().min(1),
  timeslotId: z.string().min(1),
  clientId: z.string().min(1),
});

/**
 * Collect the union of all coachIds across every timeslot in every day
 */
function collectCoachIdsFromDays(days: { timeSlots: { coachIds: string[] }[] }[]): string[] {
  const coachIds = new Set<string>();
  for (const day of days) {
    for (const slot of day.timeSlots) {
      slot.coachIds.forEach(id => coachIds.add(id));
    }
  }
  return Array.from(coachIds);
}

/**
 * Remove assignedClients IDs that aren't current clients of the gym. The editor
 * saves its whole copy of the days, which can still hold a client deleted since
 * it loaded; keeping that ID would put it back after the delete cleanup removed it.
 */
async function dropNonClientAssignments(
  days: { timeSlots: { assignedClients: string[] }[] }[],
  gymId: string
): Promise<void> {
  const ids = Array.from(new Set(days.flatMap(day => day.timeSlots.flatMap(slot => slot.assignedClients))))
    .filter(id => mongoose.isValidObjectId(id));
  const clients = await User.find({ _id: { $in: ids }, gymId, userType: UserType.CLIENT }).select('_id');
  const clientIds = new Set(clients.map(c => c.id));

  for (const day of days) {
    for (const slot of day.timeSlots) {
      slot.assignedClients = slot.assignedClients.filter(id => clientIds.has(id));
    }
  }
}

/**
 * Apply coach changes from a template save to the matching classes on the active
 * schedule, so a swapped-in coach can see those classes before the weekly reset.
 * Template saves regenerate timeslot IDs, so classes match on day, start time and
 * location. Only changed classes are touched, which keeps substitutes set directly
 * on the active schedule.
 */
async function syncCoachChangesToActiveSchedule(
  templateId: string,
  previousDays: { dayOfWeek: number; timeSlots: { startTime: string; location: string; coachIds: string[] }[] }[],
  days: { dayOfWeek: number; timeSlots: { startTime: string; location: string; coachIds: string[] }[] }[]
): Promise<void> {
  const previousCoaches = new Map<string, string[]>();
  for (const day of previousDays) {
    for (const slot of day.timeSlots) {
      previousCoaches.set(`${day.dayOfWeek}|${slot.startTime}|${slot.location}`, [...slot.coachIds]);
    }
  }

  for (const day of days) {
    for (const slot of day.timeSlots) {
      const previous = previousCoaches.get(`${day.dayOfWeek}|${slot.startTime}|${slot.location}`);
      if (!previous || [...previous].sort().join() === [...slot.coachIds].sort().join()) continue;

      await ActiveSchedule.updateOne(
        { templateId },
        { $set: { 'days.$[day].timeSlots.$[slot].coachIds': slot.coachIds } },
        {
          arrayFilters: [
            { 'day.dayOfWeek': day.dayOfWeek },
            { 'slot.startTime': slot.startTime, 'slot.location': slot.location },
          ],
        }
      );
    }
  }
}

/**
 * Find a timeslot within a template's days and, for regular coaches, verify they're
 * assigned to coach that specific timeslot. Returns the timeslot's capacity
 * on success, or null with a response already sent on failure.
 */
function findTimeslotAndCheckCoachAccess(
  template: { days: { timeSlots: { id?: string; capacity: number; coachIds: string[] }[] }[] },
  timeslotId: string,
  req: AuthenticatedRequest,
  res: Response
): number | null {
  for (const day of template.days) {
    const slot = day.timeSlots.find(s => s.id === timeslotId);
    if (slot) {
      if (isRegularCoach(req.user) && !slot.coachIds.includes(req.user!.id)) {
        res.status(403).json({
          success: false,
          error: 'You can only manage clients for timeslots you coach.',
        });
        return null;
      }
      return slot.capacity;
    }
  }

  res.status(404).json({
    success: false,
    error: 'Timeslot not found',
  });
  return null;
}

/**
 * Get all schedule templates with filtering
 */
export const getScheduleTemplates = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const { gymId, coachId } = req.query;

    const query: any = {};

    // Gym filtering - required for owners and coaches, optional for admins
    Object.assign(query, buildGymScope(req.user!, gymId as string | undefined));

    // Coach filtering - regular coaches can only see schedules they're assigned to
    if (isRegularCoach(req.user) || coachId) {
      const filterCoachId = coachId || req.user?.id;
      query['days.timeSlots.coachIds'] = filterCoachId;
    }

    const templates = await ScheduleTemplate.find(query)
      .populate('gymId', 'name')
      .populate('createdBy', 'firstName lastName')
      .sort({ createdAt: -1 });

    const response: ApiResponse<any> = {
      success: true,
      data: templates.map(template => template.toJSON()),
    };

    res.json(response);
  } catch (error) {
    console.error('Error fetching schedule templates:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch schedule templates',
    });
  }
};

/**
 * Get schedule template by ID
 */
export const getScheduleTemplateById = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = IdParamSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid schedule template ID',
      });
      return;
    }

    const { id } = validation.data;

    const template = await ScheduleTemplate.findById(id);

    if (!template) {
      res.status(404).json({
        success: false,
        error: 'Schedule template not found',
      });
      return;
    }

    // Check access permissions
    if ((req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) && template.gymId !== req.user.gymId) {
      res.status(403).json({
        success: false,
        error: 'Access denied. You can only access your own gym\'s schedules.',
      });
      return;
    }

    // Regular coaches can only view schedules they're assigned to
    if (isRegularCoach(req.user)) {
      const isAssigned = template.days.some(day =>
        day.timeSlots.some(slot => slot.coachIds.includes(req.user!.id))
      );
      if (!isAssigned) {
        res.status(403).json({
          success: false,
          error: 'Access denied. You can only view schedules you are assigned to.',
        });
        return;
      }
    }

    // Populate after access checks
    await template.populate('gymId', 'name');
    await template.populate('createdBy', 'firstName lastName');

    const response: ApiResponse<any> = {
      success: true,
      data: template.toJSON(),
    };

    res.json(response);
  } catch (error) {
    console.error('Error fetching schedule template:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch schedule template',
    });
  }
};

/**
 * Create new schedule template
 */
export const createScheduleTemplate = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = CreateScheduleTemplateSchema.safeParse(req.body);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid schedule template data',
        details: validation.error.errors,
      });
      return;
    }

    const templateData = validation.data;

    // If no days provided, initialize with all 7 days (empty timeslots)
    let days = templateData.days;
    if (!days || days.length === 0) {
      days = [
        { dayOfWeek: 0, timeSlots: [] }, // Sunday
        { dayOfWeek: 1, timeSlots: [] }, // Monday
        { dayOfWeek: 2, timeSlots: [] }, // Tuesday
        { dayOfWeek: 3, timeSlots: [] }, // Wednesday
        { dayOfWeek: 4, timeSlots: [] }, // Thursday
        { dayOfWeek: 5, timeSlots: [] }, // Friday
        { dayOfWeek: 6, timeSlots: [] }, // Saturday
      ];
    }

    // Determine gymId based on user type
    // For OWNER/COACH/CLIENT, always use their gym. For ADMIN, allow specifying gymId
    let gymId: string | undefined;
    if (req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH || req.user?.userType === UserType.CLIENT) {
      if (!req.user.gymId) {
        res.status(400).json({
          success: false,
          error: 'You must be assigned to a gym to create templates',
        });
        return;
      }
      gymId = req.user.gymId;
    } else {
      // Admin can specify gymId in request body
      gymId = req.body.gymId;
      if (!gymId) {
        res.status(400).json({
          success: false,
          error: 'Gym ID is required',
        });
        return;
      }
    }

    // Enforce one schedule template per gym
    const existingTemplate = await ScheduleTemplate.findOne({ gymId });
    if (existingTemplate) {
      res.status(409).json({
        success: false,
        error: 'A schedule template already exists for this gym. Edit the existing template instead.',
      });
      return;
    }

    // Validate coach IDs referenced by any timeslot
    const coachIds = collectCoachIdsFromDays(days);
    if (coachIds.length > 0) {
      const coachValidation = await validateCoachIds(coachIds, gymId);
      if (!coachValidation.valid) {
        res.status(400).json({
          success: false,
          error: coachValidation.error,
        });
        return;
      }
    }

    const newTemplate = new ScheduleTemplate({
      name: templateData.name,
      description: templateData.description,
      days,
      gymId,
      createdBy: req.user!.id,
    });

    const savedTemplate = await newTemplate.save();
    await savedTemplate.populate('gymId', 'name');
    await savedTemplate.populate('createdBy', 'firstName lastName');

    const response: ApiResponse<any> = {
      success: true,
      data: savedTemplate.toJSON(),
      message: 'Schedule template created successfully',
    };

    res.status(201).json(response);
  } catch (error: any) {
    console.error('Error creating schedule template:', error);

    // Handle duplicate gym error
    if (error.code === 11000) {
      res.status(409).json({
        success: false,
        error: 'A schedule template already exists for this gym',
      });
      return;
    }

    res.status(500).json({
      success: false,
      error: 'Failed to create schedule template',
    });
  }
};

/**
 * Update schedule template by ID
 */
export const updateScheduleTemplate = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const paramsValidation = IdParamSchema.safeParse(req.params);
    const bodyValidation = UpdateScheduleTemplateSchema.safeParse(req.body);

    if (!paramsValidation.success || !bodyValidation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid request data',
        details: [...(paramsValidation.error?.errors || []), ...(bodyValidation.error?.errors || [])],
      });
      return;
    }

    const { id } = paramsValidation.data;
    const { expectedUpdatedAt, ...updateData } = bodyValidation.data;

    const template = await ScheduleTemplate.findById(id);

    if (!template) {
      res.status(404).json({
        success: false,
        error: 'Schedule template not found',
      });
      return;
    }

    // Check access permissions
    if ((req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) && template.gymId !== req.user.gymId) {
      res.status(403).json({
        success: false,
        error: 'Access denied. You can only update your own gym\'s templates.',
      });
      return;
    }

    // If updating days, validate all coach IDs referenced by any timeslot
    if (updateData.days) {
      const coachIds = collectCoachIdsFromDays(updateData.days);
      if (coachIds.length > 0) {
        const coachValidation = await validateCoachIds(coachIds, template.gymId);
        if (!coachValidation.valid) {
          res.status(400).json({
            success: false,
            error: coachValidation.error,
          });
          return;
        }
      }
      await dropNonClientAssignments(updateData.days, template.gymId);
    }

    const updatedTemplate = await ScheduleTemplate.findOneAndUpdate(
      { _id: id, ...(expectedUpdatedAt && { updatedAt: new Date(expectedUpdatedAt) }) },
      updateData,
      { new: true, runValidators: true }
    )
      .populate('gymId', 'name')
      .populate('createdBy', 'firstName lastName');

    if (!updatedTemplate && expectedUpdatedAt) {
      res.status(409).json({
        success: false,
        error: 'This schedule was changed by someone else. Reload it before saving.',
      });
      return;
    }

    if (updateData.days) {
      await syncCoachChangesToActiveSchedule(id, template.days, updateData.days);
    }

    const response: ApiResponse<any> = {
      success: true,
      data: updatedTemplate ? updatedTemplate.toJSON() : null,
      message: 'Schedule template updated successfully',
    };

    res.json(response);
  } catch (error: any) {
    console.error('Error updating schedule template:', error);

    // Handle duplicate gym error
    if (error.code === 11000) {
      res.status(409).json({
        success: false,
        error: 'A schedule template already exists for this gym',
      });
      return;
    }

    res.status(500).json({
      success: false,
      error: 'Failed to update schedule template',
    });
  }
};

/**
 * Delete schedule template by ID
 */
export const deleteScheduleTemplate = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = IdParamSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid schedule template ID',
      });
      return;
    }

    const { id } = validation.data;

    const template = await ScheduleTemplate.findById(id);

    if (!template) {
      res.status(404).json({
        success: false,
        error: 'Schedule template not found',
      });
      return;
    }

    // Check access permissions
    if ((req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) && template.gymId !== req.user.gymId) {
      res.status(403).json({
        success: false,
        error: 'Access denied. You can only delete your own gym\'s templates.',
      });
      return;
    }

    // Check if there's an active schedule using this template
    const activeSchedule = await ActiveSchedule.findOne({ templateId: id });
    if (activeSchedule) {
      res.status(400).json({
        success: false,
        error: 'Cannot delete template with an active schedule. Delete the active schedule first.',
      });
      return;
    }

    await ScheduleTemplate.findByIdAndDelete(id);

    const response: ApiResponse<null> = {
      success: true,
      message: 'Schedule template deleted successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error deleting schedule template:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete schedule template',
    });
  }
};

/**
 * Add a client to a specific timeslot on the schedule template
 */
export const addTemplateTimeslotClient = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const paramsValidation = TimeslotParamSchema.safeParse(req.params);
    const bodyValidation = AddTimeslotClientSchema.safeParse(req.body);

    if (!paramsValidation.success || !bodyValidation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid request data',
        details: [...(paramsValidation.error?.errors || []), ...(bodyValidation.error?.errors || [])],
      });
      return;
    }

    const { id, timeslotId } = paramsValidation.data;
    const { clientId } = bodyValidation.data;

    const template = await ScheduleTemplate.findById(id);

    if (!template) {
      res.status(404).json({
        success: false,
        error: 'Schedule template not found',
      });
      return;
    }

    // Check access permissions
    if ((req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) && template.gymId !== req.user.gymId) {
      res.status(403).json({
        success: false,
        error: 'Access denied.',
      });
      return;
    }

    // Find the timeslot, get its capacity, and (for coaches) verify assignment
    const targetCapacity = findTimeslotAndCheckCoachAccess(template, timeslotId, req, res);
    if (targetCapacity === null) return;

    // Validate the client belongs to the same gym and has the client role
    const clientValidation = await validateClientId(clientId, template.gymId);
    if (!clientValidation.valid) {
      res.status(400).json({
        success: false,
        error: clientValidation.error,
      });
      return;
    }

    // Atomic, capacity-safe update — same pattern as the active-schedule equivalent
    const updatedTemplate = await ScheduleTemplate.findOneAndUpdate(
      {
        _id: id,
        'days.timeSlots': {
          $elemMatch: {
            _id: timeslotId,
            assignedClients: { $ne: clientId },
            [`assignedClients.${targetCapacity - 1}`]: { $exists: false },
          },
        },
      },
      {
        $addToSet: {
          'days.$[].timeSlots.$[slot].assignedClients': clientId,
        },
      },
      {
        arrayFilters: [{ 'slot._id': timeslotId }],
        new: true,
        runValidators: true,
      }
    );

    if (!updatedTemplate) {
      const recheckTemplate = await ScheduleTemplate.findById(id);
      if (recheckTemplate) {
        for (const day of recheckTemplate.days) {
          const slot = day.timeSlots.find(s => s.id === timeslotId);
          if (slot) {
            if (slot.assignedClients.includes(clientId)) {
              res.status(400).json({
                success: false,
                error: 'Client is already assigned to this timeslot',
              });
              return;
            }
            if (slot.assignedClients.length >= slot.capacity) {
              res.status(400).json({
                success: false,
                error: 'This timeslot is at full capacity',
              });
              return;
            }
          }
        }
      }

      res.status(400).json({
        success: false,
        error: 'Failed to add client to timeslot',
      });
      return;
    }

    await updatedTemplate.populate('gymId', 'name');
    await updatedTemplate.populate('createdBy', 'firstName lastName');

    const response: ApiResponse<any> = {
      success: true,
      data: updatedTemplate.toJSON(),
      message: 'Client added to timeslot successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error adding client to timeslot:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to add client to timeslot',
    });
  }
};

/**
 * Remove a client from a specific timeslot on the schedule template
 */
export const removeTemplateTimeslotClient = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = TimeslotClientParamSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid request data',
      });
      return;
    }

    const { id, timeslotId, clientId } = validation.data;

    const template = await ScheduleTemplate.findById(id);

    if (!template) {
      res.status(404).json({
        success: false,
        error: 'Schedule template not found',
      });
      return;
    }

    // Check access permissions
    if ((req.user?.userType === UserType.OWNER || req.user?.userType === UserType.COACH) && template.gymId !== req.user.gymId) {
      res.status(403).json({
        success: false,
        error: 'Access denied.',
      });
      return;
    }

    // For coaches, verify they're assigned to coach this specific timeslot
    if (findTimeslotAndCheckCoachAccess(template, timeslotId, req, res) === null) return;

    const updatedTemplate = await ScheduleTemplate.findOneAndUpdate(
      {
        _id: id,
        'days.timeSlots': { $elemMatch: { _id: timeslotId, assignedClients: clientId } },
      },
      { $pull: { 'days.$[].timeSlots.$[slot].assignedClients': clientId } },
      { arrayFilters: [{ 'slot._id': timeslotId }], new: true, runValidators: true }
    );

    if (!updatedTemplate) {
      res.status(400).json({
        success: false,
        error: 'Client is not assigned to this timeslot',
      });
      return;
    }

    await updatedTemplate.populate('gymId', 'name');
    await updatedTemplate.populate('createdBy', 'firstName lastName');

    const response: ApiResponse<any> = {
      success: true,
      data: updatedTemplate.toJSON(),
      message: 'Client removed from timeslot successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error removing client from timeslot:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to remove client from timeslot',
    });
  }
};

/**
 * Load a template the caller may edit, or null with a response already sent on failure
 */
async function findEditableTemplate(
  id: string,
  req: AuthenticatedRequest,
  res: Response
): Promise<ScheduleTemplateDocument | null> {
  const template = await ScheduleTemplate.findById(id);

  if (!template) {
    res.status(404).json({
      success: false,
      error: 'Schedule template not found',
    });
    return null;
  }

  if (req.user?.userType !== UserType.ADMIN && template.gymId !== req.user?.gymId) {
    res.status(403).json({
      success: false,
      error: 'Access denied. You can only update your own gym\'s templates.',
    });
    return null;
  }

  return template;
}

/**
 * Add a single timeslot to the schedule template
 */
export const addTemplateTimeslot = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const paramsValidation = IdParamSchema.safeParse(req.params);
    const bodyValidation = AddTemplateTimeslotSchema.safeParse(req.body);

    if (!paramsValidation.success || !bodyValidation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid request data',
        details: [...(paramsValidation.error?.errors || []), ...(bodyValidation.error?.errors || [])],
      });
      return;
    }

    const { id } = paramsValidation.data;
    const { dayOfWeek, ...details } = bodyValidation.data;

    const template = await findEditableTemplate(id, req, res);
    if (!template) return;

    const coachValidation = await validateCoachIds(details.coachIds, template.gymId);
    if (!coachValidation.valid) {
      res.status(400).json({
        success: false,
        error: coachValidation.error,
      });
      return;
    }

    // Templates can leave out days without classes, so add the day if it's missing
    const updatedTemplate =
      (await ScheduleTemplate.findOneAndUpdate(
        { _id: id, 'days.dayOfWeek': dayOfWeek },
        { $push: { 'days.$.timeSlots': details } },
        { new: true, runValidators: true }
      )) ??
      (await ScheduleTemplate.findOneAndUpdate(
        { _id: id, 'days.dayOfWeek': { $ne: dayOfWeek } },
        { $push: { days: { dayOfWeek, timeSlots: [details] } } },
        { new: true, runValidators: true }
      ));

    if (!updatedTemplate) {
      res.status(404).json({
        success: false,
        error: 'Schedule template not found',
      });
      return;
    }

    const response: ApiResponse<any> = {
      success: true,
      data: updatedTemplate.toJSON(),
      message: 'Timeslot added successfully',
    };

    res.status(201).json(response);
  } catch (error) {
    console.error('Error adding timeslot:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to add timeslot',
    });
  }
};

/**
 * Update a single timeslot on the schedule template, leaving its clients and
 * every other timeslot untouched
 */
export const updateTemplateTimeslot = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const paramsValidation = TimeslotParamSchema.safeParse(req.params);
    const bodyValidation = UpdateTemplateTimeslotSchema.safeParse(req.body);

    if (!paramsValidation.success || !bodyValidation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid request data',
        details: [...(paramsValidation.error?.errors || []), ...(bodyValidation.error?.errors || [])],
      });
      return;
    }

    const { id, timeslotId } = paramsValidation.data;
    const details = bodyValidation.data;

    const template = await findEditableTemplate(id, req, res);
    if (!template) return;

    const day = template.days.find(d => d.timeSlots.some(s => s.id === timeslotId));
    const previous = day?.timeSlots.find(s => s.id === timeslotId);
    if (!day || !previous) {
      res.status(404).json({
        success: false,
        error: 'Timeslot not found',
      });
      return;
    }

    const coachValidation = await validateCoachIds(details.coachIds, template.gymId);
    if (!coachValidation.valid) {
      res.status(400).json({
        success: false,
        error: coachValidation.error,
      });
      return;
    }

    // Matching on the client past the new capacity keeps this safe against a client being added meanwhile
    const updatedTemplate = await ScheduleTemplate.findOneAndUpdate(
      {
        _id: id,
        'days.timeSlots': {
          $elemMatch: { _id: timeslotId, [`assignedClients.${details.capacity}`]: { $exists: false } },
        },
      },
      {
        $set: {
          'days.$[].timeSlots.$[slot].startTime': details.startTime,
          'days.$[].timeSlots.$[slot].endTime': details.endTime,
          'days.$[].timeSlots.$[slot].capacity': details.capacity,
          'days.$[].timeSlots.$[slot].coachIds': details.coachIds,
          'days.$[].timeSlots.$[slot].location': details.location,
        },
      },
      {
        arrayFilters: [{ 'slot._id': timeslotId }],
        new: true,
        runValidators: true,
      }
    );

    if (!updatedTemplate) {
      res.status(400).json({
        success: false,
        error: 'Capacity is lower than the number of clients in this class',
      });
      return;
    }

    await syncCoachChangesToActiveSchedule(
      id,
      [{ dayOfWeek: day.dayOfWeek, timeSlots: [previous] }],
      [{ dayOfWeek: day.dayOfWeek, timeSlots: [details] }]
    );

    const response: ApiResponse<any> = {
      success: true,
      data: updatedTemplate.toJSON(),
      message: 'Timeslot updated successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error updating timeslot:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update timeslot',
    });
  }
};

/**
 * Delete a single timeslot from the schedule template
 */
export const deleteTemplateTimeslot = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const validation = TimeslotParamSchema.safeParse(req.params);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid request data',
      });
      return;
    }

    const { id, timeslotId } = validation.data;

    const template = await findEditableTemplate(id, req, res);
    if (!template) return;

    const updatedTemplate = await ScheduleTemplate.findOneAndUpdate(
      { _id: id, 'days.timeSlots._id': timeslotId },
      { $pull: { 'days.$[].timeSlots': { _id: timeslotId } } },
      { new: true }
    );

    if (!updatedTemplate) {
      res.status(404).json({
        success: false,
        error: 'Timeslot not found',
      });
      return;
    }

    const response: ApiResponse<any> = {
      success: true,
      data: updatedTemplate.toJSON(),
      message: 'Timeslot deleted successfully',
    };

    res.json(response);
  } catch (error) {
    console.error('Error deleting timeslot:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete timeslot',
    });
  }
};
