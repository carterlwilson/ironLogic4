import { CurrentWeekWorkoutResponse } from '@ironlogic4/shared';
import { apiRequest } from './api';

/**
 * Fetch current week workout data
 */
export async function getCurrentWeekWorkout(): Promise<CurrentWeekWorkoutResponse> {
  return apiRequest<CurrentWeekWorkoutResponse>('/api/me/workouts/current-week');
}

/**
 * Save the user's note for an activity template (an empty note clears it)
 */
export async function updateActivityNote(activityTemplateId: string, note: string): Promise<{ success: true; data: { activityTemplateId: string; note: string } }> {
  return apiRequest(`/api/me/activity-notes/${activityTemplateId}`, {
    method: 'PUT',
    body: JSON.stringify({ note }),
  });
}
