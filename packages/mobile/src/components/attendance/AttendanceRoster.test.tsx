import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it } from 'vitest';
import { AttendanceRoster } from './AttendanceRoster';
import type { DirectoryClient } from '../../hooks/useClientDirectory';
import type { FlatCoachTimeslot } from '../../utils/coachScheduleUtils';

describe('AttendanceRoster', () => {
  const slot: FlatCoachTimeslot = {
    timeslotId: 'slot-1',
    scheduleId: 'schedule-1',
    dayOfWeek: 1,
    startTime: '17:00',
    endTime: '18:00',
    capacity: 10,
    location: 'CS2',
    coachIds: ['coach-1'],
    assignedClients: [{ id: 'client-1' }],
  };
  const render = (clients: DirectoryClient[]) => renderToStaticMarkup(
    <MantineProvider>
      <AttendanceRoster
        slot={slot}
        date="2026-11-16"
        clients={clients}
        clientMap={new Map(clients.map((client) => [client.id, client]))}
        clientsLoading={clients.length === 0}
        onBack={() => {}}
      />
    </MantineProvider>
  );

  it('labels only clients who are on a trial', () => {
    const client = { id: 'client-1', firstName: 'Test', lastName: 'Person', email: 'person@example.com' };
    expect(render([{ ...client, isTrial: true }])).toContain('Trial');
    expect(render([client])).not.toContain('Trial');
  });

  it('resolves names after the directory loads even when the selected slot has no names', () => {
    expect(render([])).toContain('Unknown client');
    const loaded = render([
      { id: 'client-1', firstName: 'Test', lastName: 'Member', email: 'member@example.com' },
    ]);
    expect(loaded).toContain('Test Member');
    expect(loaded).not.toContain('Unknown client');
  });
});
