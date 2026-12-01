import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { ActivityTemplate } from '../models/ActivityTemplate.js';
import { ClientActivityNote } from '../models/ClientActivityNote.js';
import { UpdateActivityNoteSchema } from '@ironlogic4/shared';

/**
 * PUT /api/me/activity-notes/:activityTemplateId
 * Create, replace, or (with an empty note) clear the user's note for an activity template
 */
export const updateMyActivityNote = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const gymId = req.user!.gymId;
    const { activityTemplateId } = req.params;

    const bodyValidation = UpdateActivityNoteSchema.safeParse(req.body);
    if (!bodyValidation.success) {
      res.status(400).json({ success: false, error: 'Invalid note data', details: bodyValidation.error.errors });
      return;
    }
    const { note } = bodyValidation.data;

    if (!gymId || !mongoose.isValidObjectId(activityTemplateId)) {
      res.status(404).json({ success: false, error: 'Activity template not found' });
      return;
    }

    const template = await ActivityTemplate.findOne({ _id: activityTemplateId, gymId }).select('_id').lean();
    if (!template) {
      res.status(404).json({ success: false, error: 'Activity template not found' });
      return;
    }

    if (note === '') {
      await ClientActivityNote.deleteOne({ userId, activityTemplateId });
      res.json({ success: true, data: { activityTemplateId, note: '' } });
      return;
    }

    const saved = await ClientActivityNote.findOneAndUpdate(
      { userId, activityTemplateId },
      { $set: { note }, $setOnInsert: { gymId } },
      { upsert: true, new: true, runValidators: true }
    );

    res.json({ success: true, data: { activityTemplateId, note: saved.note } });
  } catch (error) {
    console.error('Error updating activity note:', error);
    res.status(500).json({ success: false, error: 'Failed to update activity note' });
  }
};
