import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import express from 'express';
import { UserType } from '@ironlogic4/shared';
import { ActiveSchedule } from '../../src/models/ActiveSchedule.js';
import { ActivityGroup } from '../../src/models/ActivityGroup.js';
import { ActivityTemplate } from '../../src/models/ActivityTemplate.js';
import { DeletedUserLog } from '../../src/models/DeletedUserLog.js';
import { Gym } from '../../src/models/Gym.js';
import { Program } from '../../src/models/Program.js';
import { ScheduleTemplate } from '../../src/models/ScheduleTemplate.js';
import { User } from '../../src/models/User.js';
import activityGroupRoutes from '../../src/routes/gym/activityGroups.js';
import activityTemplateRoutes from '../../src/routes/gym/activityTemplates.js';
import clientRoutes from '../../src/routes/gym/clients.js';
import coachRoutes from '../../src/routes/gym/coaches.js';
import programRoutes from '../../src/routes/gym/programs.js';
import scheduleRoutes from '../../src/routes/gym/schedules.js';
import { generateToken } from '../../src/utils/auth.js';

process.env.JWT_SECRET = 'gym-route-access-test-secret';

const gym = 'a'.repeat(24);
const otherGym = 'b'.repeat(24);
const item = 'c'.repeat(24);
const slotId = 'd'.repeat(24);
const person = (digit: string, userType: UserType, gymId?: string) => new User({
  _id: digit.repeat(24), userType, gymId, email: `user${digit}@example.com`, firstName: 'Test', lastName: 'User', password: 'TestPassword123!',
  refreshTokens: [{ token: `secret-refresh-${digit}`, expiresAt: new Date(Date.now() + 60_000) }],
});
const client = person('1', UserType.CLIENT, gym);
const otherClient = person('2', UserType.CLIENT, gym);
const coach = person('3', UserType.COACH, gym);
const otherCoach = person('4', UserType.COACH, gym);
const owner = person('5', UserType.OWNER, gym);
const admin = person('6', UserType.ADMIN);
const foreignCoach = person('7', UserType.COACH, otherGym);
const foreignOwner = person('8', UserType.OWNER, otherGym);
const adminCoach = person('9', UserType.COACH, gym);
adminCoach.isGymAdmin = true;
const foreignAdminCoach = person('e', UserType.COACH, otherGym);
foreignAdminCoach.isGymAdmin = true;
const users = [client, otherClient, coach, otherCoach, owner, admin, foreignCoach, foreignOwner, adminCoach, foreignAdminCoach];

type Call = (caller: typeof client, method: string, path: string, body?: object) => Promise<{ status: number; text: string }>;

async function using(fn: (call: Call, writes: () => number) => Promise<void>) {
  let writes = 0;
  // Resolves like a Mongoose query whether or not the controller chains onto it
  const query = (value: unknown) => {
    const chain: any = { then: (ok: any, fail: any) => Promise.resolve(value).then(ok, fail) };
    for (const name of ['select', 'populate', 'sort', 'skip', 'limit']) chain[name] = () => chain;
    return chain;
  };
  const write = (value: unknown) => () => { writes++; return query(value); };
  const activity = (model: any) => {
    const raw = () => new model({ _id: item, name: 'Squat', type: 'lift', gymId: gym, createdBy: owner.id });
    const populated = () => { const doc = raw(); doc.gymId = new Gym({ _id: gym, name: 'Gym' }); return doc; };
    return [
      mock.method(model, 'findById', () => ({ ...query(raw()), populate: () => query(populated()) })),
      mock.method(model, 'findByIdAndUpdate', write(raw())),
      mock.method(model, 'findByIdAndDelete', write(raw())),
      mock.method(model, 'updateMany', () => query({})),
      mock.method(model.prototype, 'save', async function (this: any) { writes++; return this; }),
      mock.method(model.prototype, 'populate', async function (this: any) { return this; }),
    ];
  };
  const schedule = (model: any) => {
    const doc = () => new model({
      _id: item, name: 'Week', gymId: gym, templateId: item, createdBy: owner.id,
      days: [{ dayOfWeek: 1, timeSlots: [{ _id: slotId, startTime: '09:00', endTime: '10:00', capacity: 8, coachIds: [otherCoach.id], location: 'Room A', assignedClients: [] }] }],
    });
    return [
      mock.method(model, 'findById', () => query(doc())),
      mock.method(model, 'findOneAndUpdate', () => { writes++; return query(doc()); }),
      mock.method(model, 'findByIdAndUpdate', () => { writes++; return query(doc()); }),
      mock.method(model, 'findByIdAndDelete', write(null)),
      mock.method(model.prototype, 'save', async function (this: any) { writes++; return this; }),
      mock.method(model.prototype, 'populate', async function (this: any) { return this; }),
    ];
  };
  const mocks = [
    mock.method(User, 'findById', (id: string) => query(users.find(user => user.id === String(id)) ?? null)),
    mock.method(User, 'find', (filter: any) => query(users.filter(user => filter.userType ? user.userType === filter.userType : filter._id.$in.includes(user.id)))),
    mock.method(User, 'findOne', () => query(null)),
    mock.method(User, 'countDocuments', () => query(1)),
    mock.method(User, 'findByIdAndUpdate', (id: string) => write(users.find(user => user.id === id))()),
    mock.method(User, 'findByIdAndDelete', write(null)),
    mock.method(User.prototype, 'save', async function (this: any) { writes++; return this; }),
    mock.method(ActiveSchedule, 'findOne', () => query(null)),
    mock.method(ScheduleTemplate, 'findOne', () => query(null)),
    mock.method(DeletedUserLog, 'create', async () => ({})),
    // No program exists, so callers who pass the role check get 404
    mock.method(Program, 'findOne', () => query(null)),
    mock.method(Program, 'findOneAndUpdate', () => query(null)),
    mock.method(Program, 'findOneAndDelete', () => query(null)),
    mock.method(Program.prototype, 'save', async function (this: any) { writes++; return this; }),
    mock.method(Program.prototype, 'populate', async function (this: any) { return this; }),
    ...schedule(ActiveSchedule), ...schedule(ScheduleTemplate), ...activity(ActivityTemplate), ...activity(ActivityGroup),
  ];
  const app = express();
  app.use(express.json());
  app.use('/clients', clientRoutes);
  app.use('/coaches', coachRoutes);
  app.use('/programs', programRoutes);
  app.use('/activity-templates', activityTemplateRoutes);
  app.use('/activity-groups', activityGroupRoutes);
  app.use('/schedules', scheduleRoutes);
  const http = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => http.once('listening', resolve));
  const { port } = http.address() as { port: number };
  try {
    await fn(async (caller, method, path, body) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: { Authorization: `Bearer ${generateToken(caller.id)}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, text: await response.text() };
    }, () => writes);
  } finally {
    await new Promise(resolve => setImmediate(resolve));
    mocks.forEach(value => value.mock.restore());
    await new Promise(resolve => http.close(resolve));
  }
}

const newClient = { email: 'new@example.com', firstName: 'New', lastName: 'Person', gymId: gym };
const clientRequests = [
  ['GET', '/clients'], ['GET', `/clients/${otherClient.id}`], ['PUT', `/clients/${otherClient.id}`, { firstName: 'Ann' }],
  ['DELETE', `/clients/${otherClient.id}/program`],
] as const;
const coachWrites = [
  ['POST', '/coaches', newClient], ['PUT', `/coaches/${otherCoach.id}`, { firstName: 'Ann' }],
  ['POST', `/coaches/${otherCoach.id}/reset-password`, {}], ['DELETE', `/coaches/${otherCoach.id}`],
] as const;
const coachReads = [['GET', '/coaches'], ['GET', `/coaches/${otherCoach.id}`]] as const;
const programWrites = [
  ['PUT', `/programs/${item}`, { name: 'New name' }], ['DELETE', `/programs/${item}`],
  ['PUT', `/programs/${item}/progress`, { blockIndex: 0, weekIndex: 0 }], ['POST', `/programs/${item}/progress/advance`],
] as const;
const templateWrites = [
  ['POST', '/activity-templates', { name: 'Squat', type: 'lift', gymId: gym }],
  ['PUT', `/activity-templates/${item}`, { name: 'New name' }], ['DELETE', `/activity-templates/${item}`],
] as const;
const groupWrites = [
  ['POST', '/activity-groups', { name: 'Legs', gymId: gym }],
  ['PUT', `/activity-groups/${item}`, { name: 'New name' }], ['DELETE', `/activity-groups/${item}`],
] as const;
const activityReads = [['GET', `/activity-templates/${item}`], ['GET', `/activity-groups/${item}`]] as const;

const enrollment = (['templates', 'active'] as const).flatMap(kind => [
  ['POST', `/schedules/${kind}/${item}/timeslots/${slotId}/clients`, { clientId: otherClient.id }],
  ['DELETE', `/schedules/${kind}/${item}/timeslots/${slotId}/clients/${otherClient.id}`],
] as const);
const scheduleEdits = [
  ['PUT', `/schedules/templates/${item}`, { name: 'New name' }],
  ['PUT', `/schedules/active/${item}/timeslots/${slotId}`, { coachIds: [otherCoach.id], location: 'Room B' }],
  ['PUT', `/schedules/templates/${item}/timeslots/${slotId}`, { startTime: '09:00', endTime: '10:00', capacity: 8, coachIds: [otherCoach.id], location: 'Room A' }],
  ['DELETE', `/schedules/templates/${item}/timeslots/${slotId}`],
] as const;
const scheduleCreates = [
  ['POST', '/schedules/templates', { name: 'Week' }], ['POST', '/schedules/active', {}],
  ['POST', `/schedules/templates/${item}/timeslots`, { dayOfWeek: 1, startTime: '11:00', endTime: '12:00', capacity: 8, coachIds: [otherCoach.id], location: 'Room A' }],
] as const;
const scheduleResets = [
  ['DELETE', `/schedules/templates/${item}`], ['POST', `/schedules/active/${item}/reset`], ['DELETE', `/schedules/active/${item}`],
] as const;
const scheduleReads = [['GET', `/schedules/templates/${item}`], ['GET', `/schedules/active/${item}`]] as const;
const scheduleWrites = [...scheduleEdits, ...scheduleResets] as const;

type Request = readonly [method: string, path: string, body?: object];
const expectAll = async (call: Call, callers: (typeof client)[], requests: readonly Request[], allowed: number[]) => {
  for (const caller of callers) {
    for (const [method, path, body] of requests) {
      const { status, text } = await call(caller, method, path, body);
      assert.ok(allowed.includes(status), `${caller.userType} ${method} ${path}: expected ${allowed.join('/')}, got ${status} ${text}`);
    }
  }
};

test('client accounts cannot use staff routes', async t => {
  for (const [name, requests] of Object.entries({
    clients: [...clientRequests, ['PATCH', `/clients/${otherClient.id}/program`, { programId: item }], ['PUT', `/clients/${client.id}`, { firstName: 'Ann' }]],
    coaches: [...coachReads, ...coachWrites], programs: programWrites, 'activity templates': templateWrites, 'activity groups': groupWrites,
  } as Record<string, Request[]>)) {
    await t.test(name, () => using(async (call, writes) => {
      await expectAll(call, [client], requests, [403]);
      assert.equal(writes(), 0);
    }));
  }
});

test('coaches cannot manage coaches or activity groups', () => using(async (call, writes) => {
  await expectAll(call, [coach], [...coachWrites, ...groupWrites], [403]);
  assert.equal(writes(), 0);
}));

test('coaches keep access to clients, coach lookups, programs and activity templates', () => using(async call => {
  await expectAll(call, [coach], [...clientRequests, ...coachReads, ...templateWrites, ...activityReads], [200, 201]);
  await expectAll(call, [coach], programWrites, [404]);
}));

test('owners and admins keep full access', () => using(async call => {
  await expectAll(call, [owner, admin], [...clientRequests, ...coachReads, ...templateWrites, ...groupWrites, ...activityReads, ...coachWrites.slice(1)], [200, 201]);
  await expectAll(call, [owner], [coachWrites[0]], [201]);
  await expectAll(call, [owner, admin], programWrites, [404]);
}));

test('owners and admins can enroll clients and change schedules in classes they do not coach', () => using(async (call, writes) => {
  await expectAll(call, [owner, admin], [...enrollment, ...scheduleWrites], [200, 201]);
  assert.ok(writes() >= 2 * (enrollment.length + scheduleWrites.length));
}));

test('clients, other gyms, and coaches of other classes cannot enroll clients', () => using(async (call, writes) => {
  await expectAll(call, [client, coach, foreignOwner, foreignCoach], enrollment, [403]);
  await expectAll(call, [client, foreignOwner, foreignCoach], scheduleWrites, [403]);
  assert.equal(writes(), 0);
}));

test('regular coaches cannot create, edit, reset or delete schedules', () => using(async (call, writes) => {
  // otherCoach coaches the only class, which still isn't enough
  await expectAll(call, [coach, otherCoach], [...scheduleCreates, ...scheduleWrites], [403]);
  await expectAll(call, [coach], scheduleReads, [403]);
  assert.equal(writes(), 0);
  await expectAll(call, [otherCoach], [...scheduleReads, ...enrollment], [200]);
}));

test('gym admin coaches can edit schedules and enroll clients in any class of their gym', () => using(async (call, writes) => {
  await expectAll(call, [adminCoach], [...scheduleReads, ...scheduleEdits, ...enrollment], [200]);
  assert.ok(writes() >= scheduleEdits.length + enrollment.length);
  await expectAll(call, [adminCoach], [scheduleCreates[0], scheduleCreates[2]], [201]);
  // The mocked gym has no template to copy, so callers who pass the role check get 404
  await expectAll(call, [adminCoach], [scheduleCreates[1]], [404]);
}));

test('gym admin coaches cannot reset or delete schedules, manage coaches, or reach another gym', () => using(async (call, writes) => {
  await expectAll(call, [adminCoach], [...scheduleResets, ...coachWrites, ...groupWrites], [403]);
  await expectAll(call, [adminCoach], [['PUT', `/coaches/${adminCoach.id}`, { isGymAdmin: true }]], [403]);
  await expectAll(call, [foreignAdminCoach], [...scheduleReads, ...scheduleWrites, scheduleCreates[2], ...enrollment], [403]);
  assert.equal(writes(), 0);
}));

test('owners can turn the gym admin flag on and off', () => using(async call => {
  await expectAll(call, [owner], [
    ['PUT', `/coaches/${otherCoach.id}`, { isGymAdmin: true }], ['PUT', `/coaches/${otherCoach.id}`, { isGymAdmin: false }],
  ], [200]);
}));

test('clients can still read activities in their own gym', () => using(async call => {
  await expectAll(call, [client], activityReads, [200]);
}));

test('staff cannot reach another gym', () => using(async (call, writes) => {
  await expectAll(call, [foreignOwner, foreignCoach], [...clientRequests.slice(1), ...coachReads.slice(1), ...coachWrites.slice(1),
    ...templateWrites, ...groupWrites, ...activityReads, ['POST', '/programs', { name: 'Program', gymId: gym }]], [403]);
  assert.equal(writes(), 0);
}));

test('refresh tokens are never returned', () => using(async call => {
  for (const path of ['/clients', '/coaches', `/coaches/${otherCoach.id}`]) {
    const { status, text } = await call(owner, 'GET', path);
    assert.equal(status, 200);
    assert.doesNotMatch(text, /secret-refresh|refreshTokens/);
  }
}));
