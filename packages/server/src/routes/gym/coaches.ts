import express from 'express';
import {
  verifyToken,
  requireGymStaffAccess,
  requireOwnerOrAdminForGym,
} from '../../middleware/auth.js';
import {
  getAllCoaches,
  getCoachById,
  createCoach,
  updateCoach,
  deleteCoach,
  resetCoachPassword,
} from '../../controllers/coaches.js';

const router = express.Router();

// List all coaches (with pagination and filtering)
router.get('/', verifyToken, requireGymStaffAccess, getAllCoaches);

// Get a single coach by ID
router.get('/:id', verifyToken, requireGymStaffAccess, getCoachById);

// Create a new coach (requires owner or admin permissions)
router.post('/', verifyToken, requireOwnerOrAdminForGym, createCoach);

// Update a coach
router.put('/:id', verifyToken, requireOwnerOrAdminForGym, updateCoach);

// Delete a coach
router.delete('/:id', verifyToken, requireOwnerOrAdminForGym, deleteCoach);

// Reset coach password
router.post('/:id/reset-password', verifyToken, requireOwnerOrAdminForGym, resetCoachPassword);

export default router;