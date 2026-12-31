import { useState } from 'react';
import { Modal, Stack, Group, Button, Text, TextInput, NumberInput, Select, MultiSelect } from '@mantine/core';
import type { AddTemplateTimeslotRequest } from '@ironlogic4/shared';
import type { FlatCoachTimeslot } from '../../utils/coachScheduleUtils';
import { formatTimeRange, getDayName } from '../../utils/scheduleUtils';

interface EditClassModalProps {
  /** The class to edit, or null to add one to the template */
  slot: FlatCoachTimeslot | null;
  source: 'template' | 'active';
  coachNames: Map<string, string>;
  saving: boolean;
  onSave: (data: AddTemplateTimeslotRequest) => void;
  onDelete: () => void;
  onClose: () => void;
}

const DAY_OPTIONS = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ value: String(day), label: getDayName(day) }));

/**
 * Form for a single class. Template classes can be fully edited; for this week's
 * classes only the coaches and location can change. Mount it only while open, so
 * it starts from the chosen class each time.
 */
export function EditClassModal({ slot, source, coachNames, saving, onSave, onDelete, onClose }: EditClassModalProps) {
  const [dayOfWeek, setDayOfWeek] = useState(String(slot?.dayOfWeek ?? 1));
  const [startTime, setStartTime] = useState(slot?.startTime ?? '09:00');
  const [endTime, setEndTime] = useState(slot?.endTime ?? '10:00');
  const [capacity, setCapacity] = useState<number | string>(slot?.capacity ?? 10);
  const [coachIds, setCoachIds] = useState<string[]>(slot?.coachIds ?? []);
  const [location, setLocation] = useState(slot?.location ?? '');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const isTemplate = source === 'template';
  const clientCount = slot?.assignedClients.length ?? 0;

  // Owners can coach a class but aren't in the coach list, so keep any we can't name
  const coachOptions = Array.from(new Set([...coachNames.keys(), ...(slot?.coachIds ?? [])])).map((id) => ({
    value: id,
    label: coachNames.get(id) ?? 'Unknown coach',
  }));

  const endTimeError = startTime && endTime && endTime <= startTime ? 'Must be after the start time' : null;
  const capacityError = Number(capacity) < clientCount ? `${clientCount} clients are in this class` : null;
  const isValid =
    !!startTime && !!endTime && !endTimeError && Number(capacity) >= 1 && !capacityError &&
    coachIds.length > 0 && !!location.trim();

  const title = slot ? `${getDayName(slot.dayOfWeek)}, ${formatTimeRange(slot.startTime, slot.endTime)}` : 'Add Class';

  if (confirmingDelete) {
    return (
      <Modal opened onClose={onClose} title={title} size="sm" centered>
        <Stack gap="md">
          <Text size="sm">
            Delete this class from the weekly template?
            {clientCount > 0 && ` ${clientCount} ${clientCount === 1 ? 'client loses their' : 'clients lose their'} recurring spot.`}
            {' '}This week's schedule keeps the class until the next reset.
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="subtle" onClick={() => setConfirmingDelete(false)} disabled={saving}>
              Cancel
            </Button>
            <Button color="red" onClick={onDelete} loading={saving}>
              Delete Class
            </Button>
          </Group>
        </Stack>
      </Modal>
    );
  }

  return (
    <Modal opened onClose={onClose} title={title} size="sm" centered>
      <Stack gap="sm">
        {isTemplate && (
          <>
            {!slot && (
              <Select
                label="Day"
                data={DAY_OPTIONS}
                value={dayOfWeek}
                onChange={(value) => value && setDayOfWeek(value)}
                allowDeselect={false}
              />
            )}
            <Group grow align="flex-start">
              <TextInput
                type="time"
                label="Start"
                value={startTime}
                onChange={(e) => setStartTime(e.currentTarget.value)}
              />
              <TextInput
                type="time"
                label="End"
                value={endTime}
                onChange={(e) => setEndTime(e.currentTarget.value)}
                error={endTimeError}
              />
            </Group>
            <NumberInput
              label="Capacity"
              min={1}
              allowDecimal={false}
              value={capacity}
              onChange={setCapacity}
              error={capacityError}
            />
          </>
        )}

        <MultiSelect
          label="Coaches"
          placeholder={coachIds.length === 0 ? 'Select coaches' : undefined}
          data={coachOptions}
          value={coachIds}
          onChange={setCoachIds}
        />
        <TextInput
          label="Location"
          maxLength={200}
          value={location}
          onChange={(e) => setLocation(e.currentTarget.value)}
        />

        <Text size="xs" c="dimmed">
          {isTemplate
            ? 'Changes start at the next weekly reset, except coach changes, which also apply this week.'
            : 'Changes only this week. The weekly template stays the same.'}
        </Text>

        <Group justify="space-between" mt="xs">
          {isTemplate && slot ? (
            <Button variant="subtle" color="red" onClick={() => setConfirmingDelete(true)} disabled={saving}>
              Delete
            </Button>
          ) : (
            <span />
          )}
          <Button
            onClick={() =>
              onSave({ dayOfWeek: Number(dayOfWeek), startTime, endTime, capacity: Number(capacity), coachIds, location: location.trim() })
            }
            loading={saving}
            disabled={!isValid}
          >
            Save
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
