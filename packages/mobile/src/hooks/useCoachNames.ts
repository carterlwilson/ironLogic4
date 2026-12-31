import { useState, useEffect } from 'react';
import { getCoaches } from '../services/coachApi';

/**
 * Names of the gym's coaches by ID. Only fetched when enabled, since only
 * gym admin coaches see or change who coaches a class.
 */
export function useCoachNames(enabled: boolean) {
  const [coachNames, setCoachNames] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;

    getCoaches()
      .then((response) => {
        setCoachNames(new Map((response.data ?? []).map((c) => [c.id, `${c.firstName} ${c.lastName}`])));
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load coaches'));
  }, [enabled]);

  return { coachNames, error };
}
