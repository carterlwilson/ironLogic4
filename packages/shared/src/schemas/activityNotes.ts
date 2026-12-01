import { z } from 'zod';

export const ACTIVITY_NOTE_MAX_LENGTH = 500;

// An empty note clears the client's note for that activity
export const UpdateActivityNoteSchema = z.object({
  note: z.string().trim().max(ACTIVITY_NOTE_MAX_LENGTH, `Note cannot exceed ${ACTIVITY_NOTE_MAX_LENGTH} characters`),
});

export type UpdateActivityNoteInput = z.infer<typeof UpdateActivityNoteSchema>;
