import { Card, Stack, Text, Group, Button, Badge, Paper } from '@mantine/core';
import { ActivityProgress } from '../../pages/WorkoutPage';
import { ActivityNotesBox } from './ActivityNotesBox';
import { MyActivityNote } from './MyActivityNote';
import type { WorkoutActivity } from '@ironlogic4/shared/types/programs';

interface OtherActivityCardProps {
  activity: WorkoutActivity;
  progress: ActivityProgress;
  onActivityComplete: (activityId: string) => void;
  onNoteSaved: (activityTemplateId: string, note: string) => void;
}

export function OtherActivityCard({
  activity,
  progress,
  onActivityComplete,
  onNoteSaved,
}: OtherActivityCardProps) {
  return (
    <Card
      shadow="sm"
      padding="lg"
      radius="md"
      withBorder
      bg={progress.completed ? 'green.0' : undefined}
    >
      <Stack gap="md">
        {/* Header */}
        <Group justify="space-between" align="flex-start">
          <div style={{ flex: 1 }}>
            <Text fw={600} size="lg">
              {activity.templateName}
            </Text>
          </div>
          {progress.completed && (
            <Badge color="green" variant="filled" size="lg">
              Complete
            </Badge>
          )}
        </Group>

        {/* Notes */}
        <ActivityNotesBox activity={activity} />
        <MyActivityNote activity={activity} onNoteSaved={onNoteSaved} />

        {/* Description */}
        {activity.description && (
          <Paper p="md" radius="md" withBorder bg="white">
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
              {activity.description}
            </Text>
          </Paper>
        )}

        {/* Mark Complete Button */}
        <Button
          variant={progress.completed ? 'outline' : 'filled'}
          color={progress.completed ? 'gray' : 'blue'}
          size="md"
          onClick={() => onActivityComplete(activity.id)}
          fullWidth
        >
          {progress.completed ? 'Mark Incomplete' : 'Mark Complete'}
        </Button>
      </Stack>
    </Card>
  );
}