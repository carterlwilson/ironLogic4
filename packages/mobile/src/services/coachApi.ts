import type { PaginatedResponse } from '@ironlogic4/shared/types/api';
import type { CoachResponse } from '@ironlogic4/shared/types/coaches';
import { apiRequest } from './api';

/**
 * Fetch the gym's coaches (server scopes to the caller's gym)
 */
export async function getCoaches(): Promise<PaginatedResponse<CoachResponse>> {
  return apiRequest<PaginatedResponse<CoachResponse>>('/api/gym/coaches?limit=100');
}
