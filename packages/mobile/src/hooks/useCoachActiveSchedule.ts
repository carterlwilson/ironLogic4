import { useState, useCallback, useEffect, useMemo } from 'react';
import { notifications } from '@mantine/notifications';
import { useAuth } from '../providers/AuthProvider';
import {
  getActiveSchedules,
  addActiveTimeslotClient,
  removeActiveTimeslotClient,
  updateActiveTimeslot,
} from '../services/scheduleApi';
import { flattenAndFilterToCoach, FlatCoachTimeslot } from '../utils/coachScheduleUtils';
import type { IActiveSchedule, UpdateTimeslotAssignmentRequest } from '@ironlogic4/shared';
import type { DirectoryClient } from './useClientDirectory';

/**
 * Coach view of the gym's active schedule — only the timeslots this coach
 * coaches, or every timeslot when showAll is set, with add/remove-client actions scoped to those timeslots.
 */
export function useCoachActiveSchedule(clientMap: Map<string, DirectoryClient>, showAll = false) {
  const { user } = useAuth();
  const [schedules, setSchedules] = useState<IActiveSchedule[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await getActiveSchedules();
      setSchedules(response.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load active schedule');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // A backgrounded PWA resumes without remounting, so re-fetch on return to
  // pick up members who joined or left a class meanwhile.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [refresh]);

  const slots = useMemo(
    () => (user ? flattenAndFilterToCoach(schedules, showAll ? null : user.id, clientMap) : []),
    [schedules, user, clientMap, showAll]
  );

  const addClient = useCallback(async (slot: FlatCoachTimeslot, clientId: string) => {
    setActionLoading((prev) => ({ ...prev, [slot.timeslotId]: true }));
    try {
      await addActiveTimeslotClient(slot.scheduleId, slot.timeslotId, clientId);
      await refresh();
    } catch (err) {
      notifications.show({
        title: 'Error',
        message: err instanceof Error ? err.message : 'Failed to add client',
        color: 'red',
      });
    } finally {
      setActionLoading((prev) => ({ ...prev, [slot.timeslotId]: false }));
    }
  }, [refresh]);

  const removeClient = useCallback(async (slot: FlatCoachTimeslot, clientId: string) => {
    setActionLoading((prev) => ({ ...prev, [slot.timeslotId]: true }));
    try {
      await removeActiveTimeslotClient(slot.scheduleId, slot.timeslotId, clientId);
      await refresh();
    } catch (err) {
      notifications.show({
        title: 'Error',
        message: err instanceof Error ? err.message : 'Failed to remove client',
        color: 'red',
      });
    } finally {
      setActionLoading((prev) => ({ ...prev, [slot.timeslotId]: false }));
    }
  }, [refresh]);

  // Resolves to whether the change was saved. Refreshes either way, since a
  // failure can mean someone else changed the schedule meanwhile.
  const save = useCallback(async (request: () => Promise<unknown>): Promise<boolean> => {
    setSaving(true);
    try {
      await request();
      return true;
    } catch (err) {
      notifications.show({
        title: 'Error',
        message: err instanceof Error ? err.message : 'Failed to save class',
        color: 'red',
      });
      return false;
    } finally {
      await refresh();
      setSaving(false);
    }
  }, [refresh]);

  const updateTimeslot = (slot: FlatCoachTimeslot, data: UpdateTimeslotAssignmentRequest) =>
    save(() => updateActiveTimeslot(slot.scheduleId, slot.timeslotId, data));

  return { slots, loading, error, refresh, addClient, removeClient, actionLoading, saving, updateTimeslot };
}
