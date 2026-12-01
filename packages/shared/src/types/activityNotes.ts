/**
 * Client Activity Note - a client's personal note on an activity template,
 * shown every time that activity appears in their workout
 */
export interface ClientActivityNote {
  id: string;
  userId: string;
  activityTemplateId: string;
  gymId: string;
  note: string;
  createdAt: Date;
  updatedAt: Date;
}
