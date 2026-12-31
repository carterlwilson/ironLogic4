import { useState, useCallback, useEffect, useMemo } from 'react';
import { notifications } from '@mantine/notifications';
import { useAuth } from '../providers/AuthProvider';
import {
  getScheduleTemplates,
  addTemplateTimeslotClient,
  removeTemplateTimeslotClient,
  addTemplateTimeslot,
  updateTemplateTimeslot,
  deleteTemplateTimeslot,
} from '../services/scheduleApi';
import { flattenAndFilterToCoach, FlatCoachTimeslot } from '../utils/coachScheduleUtils';
import type { AddTemplateTimeslotRequest, IScheduleTemplate, UpdateTemplateTimeslotRequest } from '@ironlogic4/shared';
import type { DirectoryClient } from './useClientDirectory';

/**
 * Coach view of the gym's schedule template — only the timeslots this coach
 * coaches, or every timeslot when showAll is set, with add/remove-client actions scoped to those timeslots.
 */
export function useCoachTemplate(clientMap: Map<string, DirectoryClient>, showAll: boolean) {
  const { user } = useAuth();
  const [templates, setTemplates] = useState<IScheduleTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await getScheduleTemplates();
      setTemplates(response.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load schedule template');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const slots = useMemo(
    () => (user ? flattenAndFilterToCoach(templates, showAll ? null : user.id, clientMap) : []),
    [templates, user, clientMap, showAll]
  );

  const addClient = useCallback(async (slot: FlatCoachTimeslot, clientId: string) => {
    setActionLoading((prev) => ({ ...prev, [slot.timeslotId]: true }));
    try {
      await addTemplateTimeslotClient(slot.scheduleId, slot.timeslotId, clientId);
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
      await removeTemplateTimeslotClient(slot.scheduleId, slot.timeslotId, clientId);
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

  const templateId = templates[0]?.id;

  const addTimeslot = (data: AddTemplateTimeslotRequest) => save(() => addTemplateTimeslot(templateId, data));

  const updateTimeslot = (slot: FlatCoachTimeslot, data: UpdateTemplateTimeslotRequest) =>
    save(() => updateTemplateTimeslot(slot.scheduleId, slot.timeslotId, data));

  const deleteTimeslot = (slot: FlatCoachTimeslot) =>
    save(() => deleteTemplateTimeslot(slot.scheduleId, slot.timeslotId));

  return { slots, loading, error, refresh, addClient, removeClient, actionLoading, hasTemplate: !!templateId, saving, addTimeslot, updateTimeslot, deleteTimeslot };
}
