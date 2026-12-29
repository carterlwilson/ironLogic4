import { describe, expect, it, vi } from 'vitest';
import type { IScheduleDay } from '@ironlogic4/shared';
import { addToBothSchedules, findMatchingTimeslot } from './trialEnrollment';

const slot = (id: string, startTime: string, location: string) => ({
  id, startTime, endTime: '23:00', location, capacity: 14, coachIds: ['coach'], assignedClients: [],
});

describe('findMatchingTimeslot', () => {
  const template: IScheduleDay[] = [{ dayOfWeek: 1, timeSlots: [slot('t1', '17:00', 'CS1'), slot('t2', '17:00', 'CS2')] }];

  it('matches on day, time and location when the IDs differ', () => {
    const active: IScheduleDay[] = [
      { dayOfWeek: 2, timeSlots: [slot('a0', '17:00', 'CS2')] },
      { dayOfWeek: 1, timeSlots: [slot('a1', '17:00', 'CS1'), slot('a2', '17:00', 'CS2')] },
    ];
    expect(findMatchingTimeslot(template, 't2', active)?.id).toBe('a2');
  });

  it('picks the class with the same ID when two share a day, time and location', () => {
    const twins: IScheduleDay[] = [{ dayOfWeek: 1, timeSlots: [slot('t1', '17:00', 'CS1'), slot('t2', '17:00', 'CS1')] }];
    expect(findMatchingTimeslot(twins, 't2', twins)?.id).toBe('t2');
  });

  it('follows a class moved to another location this week', () => {
    const active: IScheduleDay[] = [{ dayOfWeek: 1, timeSlots: [slot('a1', '17:00', 'CS1'), slot('t1', '17:00', 'CS3')] }];
    expect(findMatchingTimeslot(template, 't1', active)?.id).toBe('t1');
  });

  it('returns undefined when the IDs differ and several classes fit', () => {
    const active: IScheduleDay[] = [{ dayOfWeek: 1, timeSlots: [slot('a1', '17:00', 'CS1'), slot('a2', '17:00', 'CS1')] }];
    expect(findMatchingTimeslot(template, 't1', active)).toBeUndefined();
  });

  it('returns undefined when the class is missing from the other schedule', () => {
    expect(findMatchingTimeslot(template, 't1', [{ dayOfWeek: 1, timeSlots: [slot('a1', '18:00', 'CS1')] }])).toBeUndefined();
  });
});

describe('addToBothSchedules', () => {
  it('adds to this week, then the recurring roster', async () => {
    const calls: string[] = [];
    await addToBothSchedules(async () => { calls.push('active'); }, async () => { calls.push('template'); });
    expect(calls).toEqual(['active', 'template']);
  });

  it('leaves the recurring roster alone when this week is full', async () => {
    const addToTemplate = vi.fn();
    await expect(
      addToBothSchedules(() => Promise.reject(new Error('This timeslot is at full capacity')), addToTemplate)
    ).rejects.toThrow('Not added to either schedule. This week: This timeslot is at full capacity');
    expect(addToTemplate).not.toHaveBeenCalled();
  });

  it('says which add worked when only the recurring roster fails', async () => {
    await expect(
      addToBothSchedules(async () => {}, () => Promise.reject(new Error('This timeslot is at full capacity')))
    ).rejects.toThrow('Added to this week, but not to the recurring roster: This timeslot is at full capacity');
  });
});
