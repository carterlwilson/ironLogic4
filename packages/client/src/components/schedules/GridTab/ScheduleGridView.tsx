import { useEffect, useState } from 'react';
import { Stack, Group, SegmentedControl, Select, Text, Loader, Center, Paper, Box, ScrollArea, Modal, Button } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMapPin } from '@tabler/icons-react';
import type { IScheduleDay, ApiResponse } from '@ironlogic4/shared';
import { scheduleApi } from '../../../services/scheduleApi';
import type { Coach } from '../../../hooks/useCoaches';
import type { Client } from '../../../hooks/useClients';
import { getDayName } from '../../../utils/scheduleUtils';
import { addToBothSchedules, findMatchingTimeslot } from '../../../utils/trialEnrollment';
import { GridSlot } from './GridSlot';

type GridSource = 'template' | 'active';

interface GridSchedule {
  id: string;
  days: IScheduleDay[];
}

interface ScheduleGridViewProps {
  coaches: Coach[];
  clients: Client[];
  clientsLoading: boolean;
}

const ALL_LOCATIONS = '__all__';

// The last spots in every class are held for clients' weekly flex sign-ups, so the
// recurring roster never fills them; the active schedule shows them as open
const FLEX_SPOTS = 2;

// All days stay on one row; below this width per day the grid scrolls sideways
// rather than squeezing names past readability
const MIN_DAY_WIDTH = 150;
const DAY_GAP = 6;

// Monday-first ordering, matching the gym's sign-up sheet
const dayOrder = (dayOfWeek: number) => (dayOfWeek + 6) % 7;

const isAssigned = (schedule: GridSchedule, timeslotId: string, clientId: string) =>
  schedule.days.some((day) => day.timeSlots.some((ts) => ts.id === timeslotId && ts.assignedClients.includes(clientId)));

/**
 * Spreadsheet-style overview of the whole week: days across, class times down,
 * with every spot listed so open availability is visible at a glance.
 * Can show either the recurring roster (template) or this week's active schedule.
 *
 * Fetches its own copies of both schedules on mount so it always reflects the
 * latest saved data (including autosaves from the template editor tab).
 */
export function ScheduleGridView({ coaches, clients, clientsLoading }: ScheduleGridViewProps) {
  const [source, setSource] = useState<GridSource>('template');
  const [location, setLocation] = useState<string>(ALL_LOCATIONS);
  const [template, setTemplate] = useState<GridSchedule | null>(null);
  const [active, setActive] = useState<GridSchedule | null>(null);
  const [loading, setLoading] = useState(true);
  // A picked trial client waiting for the user to choose which schedule(s) they go on
  const [pendingTrial, setPendingTrial] = useState<{ client: Client; timeslotId: string } | null>(null);
  const [savingTrial, setSavingTrial] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const [templateResponse, activeResponse] = await Promise.all([
          scheduleApi.getTemplates(),
          scheduleApi.getActiveSchedule(),
        ]);
        setTemplate(templateResponse.data?.[0] ?? null);
        setActive(activeResponse.data ?? null);
      } catch (error) {
        notifications.show({
          title: 'Error',
          message: error instanceof Error ? error.message : 'Failed to load schedule',
          color: 'red',
          autoClose: 5000,
        });
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  const schedule = source === 'template' ? template : active;

  const applyMutation = async (target: GridSource, request: () => Promise<ApiResponse<GridSchedule>>) => {
    const response = await request();
    if (!response.data) return;
    const updated = { id: response.data.id, days: response.data.days };
    if (target === 'template') {
      setTemplate(updated);
    } else {
      setActive(updated);
    }
  };

  const handleMutation = async (mutate: () => Promise<void>) => {
    try {
      await mutate();
    } catch (error) {
      notifications.show({
        title: 'Error',
        message: error instanceof Error ? error.message : 'Failed to update timeslot',
        color: 'red',
        autoClose: 5000,
      });
    }
  };

  const addClient = (target: GridSource, scheduleId: string, timeslotId: string, clientId: string) =>
    applyMutation(target, () =>
      target === 'template'
        ? scheduleApi.addTemplateTimeslotClient(scheduleId, timeslotId, clientId)
        : scheduleApi.addActiveTimeslotClient(scheduleId, timeslotId, clientId)
    );

  const handleAdd = (timeslotId: string, clientId: string) => {
    if (!schedule) return Promise.resolve();
    const client = clients.find((c) => c.id === clientId);
    if (client?.isTrial) {
      setPendingTrial({ client, timeslotId });
      return Promise.resolve();
    }
    return handleMutation(() => addClient(source, schedule.id, timeslotId, clientId));
  };

  // The class a trial client was picked for, as it appears in each schedule
  const findPendingSlot = (target: GridSource) => {
    const targetSchedule = target === 'template' ? template : active;
    if (!pendingTrial || !schedule || !targetSchedule) return undefined;
    return findMatchingTimeslot(schedule.days, pendingTrial.timeslotId, targetSchedule.days);
  };
  const pendingTemplateSlot = findPendingSlot('template');
  const pendingActiveSlot = findPendingSlot('active');

  const handleAddTrial = async (target: GridSource | 'both') => {
    if (!pendingTrial) return;
    const { client } = pendingTrial;
    // Already being on one of the schedules shouldn't stop the other add. Checked against
    // the latest data because someone else may have added them since the grid loaded.
    const addToActive = async () => {
      if (!active || !pendingActiveSlot) return;
      const latest = (await scheduleApi.getActiveSchedule()).data;
      if (latest && isAssigned(latest, pendingActiveSlot.id, client.id)) return setActive(latest);
      await addClient('active', active.id, pendingActiveSlot.id, client.id);
    };
    const addToTemplate = async () => {
      if (!template || !pendingTemplateSlot) return;
      const latest = (await scheduleApi.getTemplates()).data?.[0];
      if (latest && isAssigned(latest, pendingTemplateSlot.id, client.id)) return setTemplate(latest);
      await addClient('template', template.id, pendingTemplateSlot.id, client.id);
    };

    setSavingTrial(true);
    await handleMutation(() => {
      if (target === 'both') return addToBothSchedules(addToActive, addToTemplate);
      return target === 'active' ? addToActive() : addToTemplate();
    });
    setSavingTrial(false);
    setPendingTrial(null);
  };

  const handleRemove = (timeslotId: string, clientId: string) => {
    if (!schedule) return Promise.resolve();
    return handleMutation(() => applyMutation(source, () =>
      source === 'template'
        ? scheduleApi.removeTemplateTimeslotClient(schedule.id, timeslotId, clientId)
        : scheduleApi.removeActiveTimeslotClient(schedule.id, timeslotId, clientId)
    ));
  };

  const days = [...(schedule?.days ?? [])]
    .filter((day) => day.timeSlots.length > 0)
    .sort((a, b) => dayOrder(a.dayOfWeek) - dayOrder(b.dayOfWeek));

  const locations = [
    ...new Set(days.flatMap((day) => day.timeSlots.map((ts) => ts.location.trim()).filter(Boolean))),
  ].sort();

  const matchesLocation = (slotLocation: string) =>
    location === ALL_LOCATIONS || slotLocation.trim() === location;

  const startTimes = [
    ...new Set(
      days.flatMap((day) => day.timeSlots.filter((ts) => matchesLocation(ts.location)).map((ts) => ts.startTime))
    ),
  ].sort();

  const reservedSpots = source === 'template' ? FLEX_SPOTS : 0;

  const openSpotsForDay = (day: IScheduleDay) =>
    day.timeSlots
      .filter((ts) => matchesLocation(ts.location))
      .reduce((sum, ts) => sum + Math.max(0, ts.capacity - reservedSpots - ts.assignedClients.length), 0);

  if (loading) {
    return (
      <Center py="xl">
        <Loader />
      </Center>
    );
  }

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap">
        <SegmentedControl
          value={source}
          onChange={(value) => {
            setSource(value as GridSource);
            setLocation(ALL_LOCATIONS);
          }}
          data={[
            { value: 'template', label: 'Recurring roster' },
            { value: 'active', label: 'This week' },
          ]}
        />
        {locations.length > 1 && (
          <Select
            w={220}
            leftSection={<IconMapPin size={16} />}
            value={location}
            onChange={(value) => setLocation(value ?? ALL_LOCATIONS)}
            data={[{ value: ALL_LOCATIONS, label: 'All locations' }, ...locations]}
            allowDeselect={false}
          />
        )}
      </Group>

      <Text size="sm" c="dimmed">
        {source === 'template'
          ? 'Changes to the recurring roster carry into the active schedule the next time it is reset.'
          : "Changes here only affect this week's active schedule and are replaced at the next reset."}
        {' Trial clients are in bold red.'}
      </Text>

      {!schedule || days.length === 0 ? (
        <Paper withBorder p="xl">
          <Text ta="center" c="dimmed">
            {source === 'template'
              ? 'No schedule template yet. Create one in the Schedule Template tab.'
              : 'No active schedule yet. Create one in the Active Schedule tab.'}
          </Text>
        </Paper>
      ) : (
        <ScrollArea type="auto" offsetScrollbars>
          <Box
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${days.length}, minmax(${MIN_DAY_WIDTH}px, 1fr))`,
              gap: DAY_GAP,
              alignItems: 'start',
            }}
          >
            {days.map((day) => (
              <Paper key={day.dayOfWeek} withBorder p={4} bg="var(--mantine-color-default-hover)">
                <Text fw={700} size="sm" ta="center">
                  {getDayName(day.dayOfWeek)}
                </Text>
                <Text size="xs" c="dimmed" ta="center">
                  {openSpotsForDay(day)} open spots
                </Text>
              </Paper>
            ))}

            {startTimes.flatMap((startTime) =>
              days.map((day) => (
                <Stack key={`${startTime}-${day.dayOfWeek}`} gap={DAY_GAP}>
                  {day.timeSlots
                    .filter((ts) => ts.startTime === startTime && matchesLocation(ts.location))
                    .map((ts) => (
                      <GridSlot
                        key={ts.id}
                        timeslot={ts}
                        coaches={coaches}
                        clients={clients}
                        clientsLoading={clientsLoading}
                        onAdd={(clientId) => handleAdd(ts.id, clientId)}
                        onRemove={(clientId) => handleRemove(ts.id, clientId)}
                        reservedSpots={reservedSpots}
                      />
                    ))}
                </Stack>
              ))
            )}
          </Box>
        </ScrollArea>
      )}

      <Modal
        opened={pendingTrial !== null}
        onClose={() => setPendingTrial(null)}
        title={`Add ${pendingTrial?.client.firstName || pendingTrial?.client.email} (trial)`}
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Text size="sm">
            Adding to both holds a spot this week and keeps it reserved on the recurring roster if they join.
          </Text>
          {(!pendingActiveSlot || !pendingTemplateSlot) && (
            <Text size="sm" c="red">
              This class couldn't be matched on {pendingActiveSlot ? 'the recurring roster' : "this week's schedule"}.
            </Text>
          )}
          <Button
            color="forestGreen"
            data-autofocus
            loading={savingTrial}
            disabled={!pendingActiveSlot || !pendingTemplateSlot}
            onClick={() => void handleAddTrial('both')}
          >
            Both
          </Button>
          <Button
            variant="light"
            color="forestGreen"
            disabled={savingTrial || !pendingActiveSlot}
            onClick={() => void handleAddTrial('active')}
          >
            This week only
          </Button>
          <Button
            variant="light"
            color="forestGreen"
            disabled={savingTrial || !pendingTemplateSlot}
            onClick={() => void handleAddTrial('template')}
          >
            Recurring only
          </Button>
        </Stack>
      </Modal>
    </Stack>
  );
}
