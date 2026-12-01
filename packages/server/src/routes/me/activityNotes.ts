import express from 'express';
import { verifyToken, requireRole } from '../../middleware/auth.js';
import { UserType } from '@ironlogic4/shared';
import { updateMyActivityNote } from '../../controllers/activityNotes.js';

const router = express.Router();

// All routes require authentication and CLIENT or COACH role (coaches track their own workouts too)
router.use(verifyToken);
router.use(requireRole([UserType.CLIENT, UserType.COACH]));

// PUT /api/me/activity-notes/:activityTemplateId
router.put('/:activityTemplateId', updateMyActivityNote);

export default router;
