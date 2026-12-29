import type { IScheduleDay, ITimeSlot } from '@ironlogic4/shared';

/**
 * Find the same class in the other schedule. Falls back to day, time and location
 * because editing the template can give its timeslots new IDs until the next reset.
 * Returns undefined if that fits several classes, rather than guessing.
 */
export function findMatchingTimeslot(
  from: IScheduleDay[],
  timeslotId: string,
  to: IScheduleDay[]
): ITimeSlot | undefined {
  const sameId = to.flatMap((d) => d.timeSlots).find((ts) => ts.id === timeslotId);
  if (sameId) return sameId;

  for (const day of from) {
    const slot = day.timeSlots.find((ts) => ts.id === timeslotId);
    if (!slot) continue;
    const matches = to
      .filter((d) => d.dayOfWeek === day.dayOfWeek)
      .flatMap((d) => d.timeSlots)
      .filter((ts) => ts.startTime === slot.startTime && ts.location === slot.location);
    return matches.length === 1 ? matches[0] : undefined;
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
