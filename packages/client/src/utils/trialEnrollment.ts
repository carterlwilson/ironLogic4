import type { IScheduleDay, ITimeSlot } from '@ironlogic4/shared';

/**
 * Find the same class in the other schedule. Matched by day, time and location
 * because editing the template can give its timeslots new IDs until the next reset.
 */
export function findMatchingTimeslot(
  from: IScheduleDay[],
  timeslotId: string,
  to: IScheduleDay[]
): ITimeSlot | undefined {
  for (const day of from) {
    const slot = day.timeSlots.find((ts) => ts.id === timeslotId);
    if (!slot) continue;
    return to
      .filter((d) => d.dayOfWeek === day.dayOfWeek)
      .flatMap((d) => d.timeSlots)
      .find((ts) => ts.startTime === slot.startTime && ts.location === slot.location);
  }
  return undefined;
}

/**
 * Add a client to this week and then the recurring roster. This week goes first
 * so that a full class stops the whole thing before a recurring spot is reserved.
 */
export async function addToBothSchedules(
  addToActive: () => Promise<void>,
  addToTemplate: () => Promise<void>
): Promise<void> {
  try {
    await addToActive();
  } catch (error) {
    throw new Error(`Not added to either schedule. This week: ${errorMessage(error)}`);
  }
  try {
    await addToTemplate();
  } catch (error) {
    throw new Error(`Added to this week, but not to the recurring roster: ${errorMessage(error)}`);
  }
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Failed to update timeslot');
