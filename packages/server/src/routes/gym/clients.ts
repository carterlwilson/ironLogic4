import express from 'express';
import {
  verifyToken,
  requireGymStaffAccess,
} from '../../middleware/auth.js';
import {
  getAllClients,
  getClientById,
  createClient,
  updateClient,
  deleteClient,
  assignProgram,
  unassignProgram,
  sendClientInvite,
} from '../../controllers/clients.js';

const router = express.Router();

// List all clients (with pagination and filtering)
router.get('/', verifyToken, requireGymStaffAccess, getAllClients);

// Get a single client by ID
router.get('/:id', verifyToken, requireGymStaffAccess, getClientById);

// Create a new client (requires gym staff permissions)
router.post('/', verifyToken, requireGymStaffAccess, createClient);

// Send an email invite to a new client
router.post('/invite', verifyToken, requireGymStaffAccess, sendClientInvite);

// Update a client
router.put('/:id', verifyToken, requireGymStaffAccess, updateClient);

// Delete a client
router.delete('/:id', verifyToken, requireGymStaffAccess, deleteClient);

// Assign a program to a client
router.patch('/:id/program', verifyToken, requireGymStaffAccess, assignProgram);

// Unassign a program from a client
router.delete('/:id/program', verifyToken, requireGymStaffAccess, unassignProgram);

export default router;