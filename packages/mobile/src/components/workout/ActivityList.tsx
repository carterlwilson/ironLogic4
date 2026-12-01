import { memo } from 'react';
import { Stack } from '@mantine/core';
import { ActivityType } from '@ironlogic4/shared';
import { LiftActivityCard } from './LiftActivityCard';
import { CardioActivityCard } from './CardioActivityCard';
import { OtherActivityCard } from './OtherActivityCard';
import { ActivityProgress } from '../../pages/WorkoutPage';

import type { WorkoutActivity } from '@ironlogic4/shared/types/programs';

interface ActivityListProps {
  activities: WorkoutActivity[];
  getProgress: (activityId: string) => ActivityProgress;
  onSetComplete: (activityId: string, setIndex: number) => void;
  onActivityComplete: (activityId: string) => void;
  onDataRefresh?: () => void;
  onNoteSaved: (activityTemplateId: string, note: string) => void;
}

export const ActivityList = memo(function ActivityList({
  activities,
  getProgress,
  onSetComplete,
  onActivityComplete,
  onDataRefresh,
  onNoteSaved,
}: ActivityListProps) {
  return (
    <Stack gap="md">
      {activities.map((activity) => {
        const progress = getProgress(activity.id);

        if (activity.type === ActivityType.LIFT) {
          return (
            <LiftActivityCard
              key={activity.id}
              activity={activity}
              progress={progress}
              onSetComplete={onSetComplete}
              onActivityComplete={onActivityComplete}
              onDataRefresh={onDataRefresh}
              onNoteSaved={onNoteSaved}
            />
          );
        }

        if (activity.type === ActivityType.CARDIO) {
          return (
            <CardioActivityCard
              key={activity.id}
              activity={activity}
              progress={progress}
              onActivityComplete={onActivityComplete}
              onNoteSaved={onNoteSaved}
            />
          );
        }

        return (
          <OtherActivityCard
            key={activity.id}
            activity={activity}
            progress={progress}
            onActivityComplete={onActivityComplete}
            onNoteSaved={onNoteSaved}
          />
        );
      })}
    </Stack>
  );
});