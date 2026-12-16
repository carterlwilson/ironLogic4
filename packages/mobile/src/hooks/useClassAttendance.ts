import { useState, useCallback, useEffect, useMemo } from 'react';
import { notifications } from '@mantine/notifications';
import { AttendanceStatus } from '@ironlogic4/shared';
import { getClassAttendance, submitClassAttendance } from '../services/attendanceApi';
import type { FlatCoachTimeslot } from '../utils/coachScheduleUtils';

/**
 * Roster state for taking attendance on one class and date: signed-up
 * clients plus any walk-ins, each marked present or absent. Seeds from
 * anything already recorded; unrecorded signed-up clients default to present.
 * The roster follows slot.assignedClients, so a schedule refresh adds and drops
 * sign-ups without losing unsaved marks.
 */
export function useClassAttendance(slot: FlatCoachTimeslot, date: string) {
  const [marks, setMarks] = useState<Record<string, AttendanceStatus>>({});
  // Recorded clients and added walk-ins, whether or not they're also signed up
  const [extraIds, setExtraIds] = useState<string[]>([]);
  const [alreadyRecorded, setAlreadyRecorded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await getClassAttendance(slot.timeslotId, date);
      setMarks(Object.fromEntries(response.data.map((r) => [r.clientId, r.status])));
      setExtraIds(response.data.map((r) => r.clientId));
      setAlreadyRecorded(response.data.length > 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load attendance');
    } finally {
      setLoading(false);
    }
  }, [slot.timeslotId, date]);

  useEffect(() => {
    load();
  }, [load]);

  const { statuses, walkInIds } = useMemo(() => {
    const signedUpIds = slot.assignedClients.map((c) => c.id);
    const walkInIds = extraIds.filter((id) => !signedUpIds.includes(id));
    const statuses: Record<string, AttendanceStatus> = {};
    for (const id of [...signedUpIds, ...walkInIds]) {
      statuses[id] = marks[id] ?? AttendanceStatus.PRESENT;
    }
    return { statuses, walkInIds };
  }, [slot.assignedClients, extraIds, marks]);

  const setStatus = useCallback((clientId: string, status: AttendanceStatus) => {
    setMarks((prev) => ({ ...prev, [clientId]: status }));
  }, []);

  const addWalkIn = useCallback((clientId: string) => {
    setExtraIds((prev) => (prev.includes(clientId) ? prev : [...prev, clientId]));
    setMarks((prev) => ({ ...prev, [clientId]: AttendanceStatus.PRESENT }));
  }, []);

  const removeWalkIn = useCallback((clientId: string) => {
    setExtraIds((prev) => prev.filter((id) => id !== clientId));
    setMarks((prev) => {
      const next = { ...prev };
      delete next[clientId];
      return next;
    });
  }, []);

  const { presentCount, absentCount } = useMemo(() => {
    const values = Object.values(statuses);
    return {
      presentCount: values.filter((s) => s === AttendanceStatus.PRESENT).length,
      absentCount: values.filter((s) => s === AttendanceStatus.ABSENT).length,
    };
  }, [statuses]);

  const submit = useCallback(async (): Promise<boolean> => {
    const entries = Object.entries(statuses).map(([clientId, status]) => ({ clientId, status }));
    if (entries.length === 0) return false;

    setSubmitting(true);
    try {
      await submitClassAttendance({ timeslotId: slot.timeslotId, date, entries });
      notifications.show({
        title: 'Attendance Saved',
        message: `${presentCount} present, ${absentCount} absent`,
        color: 'green',
      });
      return true;
    } catch (err) {
      notifications.show({
        title: 'Error',
        message: err instanceof Error ? err.message : 'Failed to save attendance',
        color: 'red',
      });
      return false;
    } finally {
      setSubmitting(false);
    }
  }, [statuses, slot.timeslotId, date, presentCount, absentCount]);

  return {
    statuses,
    walkInIds,
    alreadyRecorded,
    loading,
    submitting,
    error,
    presentCount,
    absentCount,
    setStatus,
    addWalkIn,
    removeWalkIn,
    submit,
  };
}
