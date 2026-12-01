import { useState } from 'react';
import { Paper, Group, Text, Button, ActionIcon, Textarea, Stack } from '@mantine/core';
import { IconNote, IconPencil, IconPlus } from '@tabler/icons-react';
import { ACTIVITY_NOTE_MAX_LENGTH } from '@ironlogic4/shared';
import type { WorkoutActivity } from '@ironlogic4/shared/types/programs';
import { updateActivityNote } from '../../services/workoutApi';

interface MyActivityNoteProps {
  activity: WorkoutActivity;
  onNoteSaved: (activityTemplateId: string, note: string) => void;
}

export function MyActivityNote({ activity, onNoteSaved }: MyActivityNoteProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startEditing = () => {
    setDraft(activity.clientNote ?? '');
    setError(null);
    setEditing(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await updateActivityNote(activity.activityTemplateId, draft.trim());
      onNoteSaved(activity.activityTemplateId, response.data.note);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save note');
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <Stack gap="xs">
        <Textarea
          label="My note"
          placeholder="e.g. Seat height 4, use the wide grip"
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          maxLength={ACTIVITY_NOTE_MAX_LENGTH}
          autosize
          minRows={2}
          autoFocus
          error={error}
          description={`${draft.length}/${ACTIVITY_NOTE_MAX_LENGTH}`}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
        />
        <Group justify="flex-end" gap="xs">
          <Button variant="default" size="xs" onClick={() => setEditing(false)} disabled={saving}>
            Cancel
          </Button>
          <Button size="xs" onClick={handleSave} loading={saving}>
            Save
          </Button>
        </Group>
      </Stack>
    );
  }

  if (!activity.clientNote) {
    return (
      <Group justify="flex-start">
        <Button variant="filled" size="sm" leftSection={<IconPlus size={16} />} onClick={startEditing}>
          Add Notes
        </Button>
      </Group>
    );
  }

  return (
    <Paper p="md" radius="md" withBorder bg="gray.0">
      <Group gap="xs" align="flex-start" wrap="nowrap">
        <IconNote size={18} color="var(--mantine-color-gray-6)" style={{ flexShrink: 0, marginTop: 2 }} />
        <Text size="sm" style={{ whiteSpace: 'pre-wrap', flex: 1 }}>
          {activity.clientNote}
        </Text>
        <ActionIcon variant="subtle" color="gray" size="sm" onClick={startEditing} aria-label="Edit my note">
          <IconPencil size={16} />
        </ActionIcon>
      </Group>
    </Paper>
  );
}
