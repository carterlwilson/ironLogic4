import mongoose from 'mongoose';
import { apiFetch } from '../support/apiClient';
import { connectDb, disconnectDb, createTestUser, deleteTestUser } from '../support/db';
import { BASE_URL } from '../support/constants';

const PASSWORD = 'TestPassword123!';

async function createGymUser(email: string, userType: string, userGymId: string): Promise<string> {
  const id = await createTestUser({ email, userType, password: PASSWORD });
  const conn = await connectDb();
  await conn.collection('users').updateOne(
    { _id: new mongoose.Types.ObjectId(id) },
    { $set: { gymId: userGymId } }
  );
  return id;
}

async function loginUser(email: string): Promise<string> {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const body = await res.json();
  return body.data.accessToken;
}

// Own gym so the one-template-per-gym index can't collide with other suites
const gymId = new mongoose.Types.ObjectId().toString();
const otherGymId = new mongoose.Types.ObjectId().toString();
let ownerId: string;
let clientId: string;
let secondClientId: string;
let otherGymClientId: string;
let coachId: string;
let newCoachId: string;
let substituteCoachId: string;
let ownerToken: string;
let templateId: string;
let activeScheduleId: string;

beforeAll(async () => {
  ownerId = await createGymUser('test-tmpl-owner@ironlogic4.test', 'owner', gymId);
  clientId = await createGymUser('test-tmpl-client@ironlogic4.test', 'client', gymId);
  secondClientId = await createGymUser('test-tmpl-client2@ironlogic4.test', 'client', gymId);
  otherGymClientId = await createGymUser('test-tmpl-othergym@ironlogic4.test', 'client', otherGymId);
  coachId = await createGymUser('test-tmpl-coach@ironlogic4.test', 'coach', gymId);
  newCoachId = await createGymUser('test-tmpl-coach2@ironlogic4.test', 'coach', gymId);
  substituteCoachId = await createGymUser('test-tmpl-coach3@ironlogic4.test', 'coach', gymId);
  ownerToken = await loginUser('test-tmpl-owner@ironlogic4.test');

  const conn = await connectDb();
  const result = await conn.collection('scheduletemplates').insertOne({
    gymId,
    name: 'TEST_Template',
    createdBy: ownerId,
    days: [{ dayOfWeek: 1, timeSlots: [] }],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  templateId = result.insertedId.toString();

  const active = await conn.collection('activeschedules').insertOne({
    gymId,
    templateId,
    days: [{ dayOfWeek: 1, timeSlots: [] }],
    lastResetAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  activeScheduleId = active.insertedId.toString();
});

afterAll(async () => {
  const conn = await connectDb();
  await conn.collection('scheduletemplates').deleteOne({ _id: new mongoose.Types.ObjectId(templateId) });
  await conn.collection('activeschedules').deleteOne({ _id: new mongoose.Types.ObjectId(activeScheduleId) });
  for (const id of [ownerId, clientId, secondClientId, otherGymClientId, coachId, newCoachId, substituteCoachId]) {
    await deleteTestUser(id);
  }
  await disconnectDb();
});

describe('PUT /api/gym/schedules/templates/:id', () => {
  it("drops assigned clients that aren't current clients of the gym", async () => {
    const deletedClientId = new mongoose.Types.ObjectId().toString();

    const res = await apiFetch('PUT', `/api/gym/schedules/templates/${templateId}`, {
      days: [{
        dayOfWeek: 1,
        timeSlots: [{
          id: new mongoose.Types.ObjectId().toString(),
          startTime: '08:00',
          endTime: '09:00',
          capacity: 10,
          coachIds: [ownerId],
          location: 'Main floor',
          assignedClients: [clientId, deletedClientId, otherGymClientId, ownerId, 'not-an-id'],
        }],
      }],
    }, ownerToken);

    expect(res.status).toBe(200);
    expect(res.json.data.days[0].timeSlots[0].assignedClients).toEqual([clientId]);
  });
});

describe('PUT /api/gym/schedules/templates/:id coach changes', () => {
  function slot(startTime: string, coach: string) {
    return {
      id: new mongoose.Types.ObjectId().toString(),
      startTime,
      endTime: `${String(Number(startTime.slice(0, 2)) + 1).padStart(2, '0')}:00`,
      capacity: 10,
      coachIds: [coach],
      location: 'Main floor',
      assignedClients: [],
    };
  }

  function saveTemplate(timeSlots: ReturnType<typeof slot>[]) {
    return apiFetch('PUT', `/api/gym/schedules/templates/${templateId}`, {
      days: [{ dayOfWeek: 1, timeSlots }],
    }, ownerToken);
  }

  async function activeSlots(): Promise<any[]> {
    const conn = await connectDb();
    const schedule = await conn.collection('activeschedules').findOne({ _id: new mongoose.Types.ObjectId(activeScheduleId) });
    return schedule!.days[0].timeSlots;
  }

  async function setActiveCoach(startTime: string, coach: string): Promise<void> {
    const conn = await connectDb();
    await conn.collection('activeschedules').updateOne(
      { _id: new mongoose.Types.ObjectId(activeScheduleId) },
      { $set: { 'days.0.timeSlots.$[slot].coachIds': [coach] } },
      { arrayFilters: [{ 'slot.startTime': startTime }] }
    );
  }

  beforeEach(async () => {
    const res = await saveTemplate([slot('08:00', coachId), slot('09:00', coachId)]);
    expect(res.status).toBe(200);

    const conn = await connectDb();
    await conn.collection('activeschedules').updateOne(
      { _id: new mongoose.Types.ObjectId(activeScheduleId) },
      {
        $set: {
          days: [{
            dayOfWeek: 1,
            timeSlots: ['08:00', '09:00'].map((startTime) => ({
              ...slot(startTime, coachId),
              _id: new mongoose.Types.ObjectId(),
              assignedClients: [clientId],
            })),
          }],
        },
      }
    );
  });

  it('applies a coach swap to the matching active class only', async () => {
    const res = await saveTemplate([slot('08:00', newCoachId), slot('09:00', coachId)]);
    expect(res.status).toBe(200);

    const [changed, unchanged] = await activeSlots();
    expect(changed.coachIds).toEqual([newCoachId]);
    expect(changed.assignedClients).toEqual([clientId]);
    expect(unchanged.coachIds).toEqual([coachId]);
  });

  it('keeps a substitute set on the active schedule when that class is unchanged', async () => {
    await setActiveCoach('09:00', substituteCoachId);

    await saveTemplate([slot('08:00', newCoachId), slot('09:00', coachId)]);

    const [, substituted] = await activeSlots();
    expect(substituted.coachIds).toEqual([substituteCoachId]);
  });

  it('replaces a substitute when the template changes that class', async () => {
    await setActiveCoach('09:00', substituteCoachId);

    await saveTemplate([slot('08:00', coachId), slot('09:00', newCoachId)]);

    const [, changed] = await activeSlots();
    expect(changed.coachIds).toEqual([newCoachId]);
  });

  it('leaves the active schedule alone for a class that moved', async () => {
    const res = await saveTemplate([slot('10:00', newCoachId), slot('09:00', coachId)]);
    expect(res.status).toBe(200);

    const slots = await activeSlots();
    expect(slots.map((s) => s.coachIds)).toEqual([[coachId], [coachId]]);
  });
});

describe('saving over a newer version of the template', () => {
  it('refuses the save and keeps the newer version', async () => {
    const load = async () => (await apiFetch('GET', `/api/gym/schedules/templates/${templateId}`, undefined, ownerToken)).json.data;
    const save = (name: string, expectedUpdatedAt: string) =>
      apiFetch('PUT', `/api/gym/schedules/templates/${templateId}`, { name, expectedUpdatedAt }, ownerToken);

    const { updatedAt } = await load();
    const first = await save('First save', updatedAt);
    expect(first.status).toBe(200);
    expect((await save('Stale save', updatedAt)).status).toBe(409);
    expect((await load()).name).toBe('First save');
    expect((await save('Second save', first.json.data.updatedAt)).status).toBe(200);
  });
});

describe('single template timeslots', () => {
  const details = (overrides = {}) => ({
    startTime: '08:00', endTime: '09:00', capacity: 10, coachIds: [coachId], location: 'Main floor', ...overrides,
  });
  const slots = (res: any, dayOfWeek = 1) => res.json.data.days.find((d: any) => d.dayOfWeek === dayOfWeek).timeSlots;
  const url = () => `/api/gym/schedules/templates/${templateId}/timeslots`;
  let first: any;
  let second: any;

  beforeEach(async () => {
    const conn = await connectDb();
    await conn.collection('scheduletemplates').updateOne(
      { _id: new mongoose.Types.ObjectId(templateId) },
      { $set: { days: [{ dayOfWeek: 1, timeSlots: [] }] } }
    );
    await apiFetch('POST', url(), { ...details(), dayOfWeek: 1 }, ownerToken);
    const res = await apiFetch('POST', url(), { ...details({ startTime: '10:00', endTime: '11:00' }), dayOfWeek: 1 }, ownerToken);
    expect(res.status).toBe(201);
    [first, second] = slots(res);
    const enroll = await apiFetch('POST', `${url()}/${first.id}/clients`, { clientId }, ownerToken);
    expect(enroll.status).toBe(200);
  });

  it('adds a class on a day the template left out', async () => {
    const res = await apiFetch('POST', url(), { ...details(), dayOfWeek: 3 }, ownerToken);
    expect(res.status).toBe(201);
    expect(slots(res, 3)).toHaveLength(1);
    expect(slots(res, 3)[0].id).toBeTruthy();
    expect(slots(res)).toHaveLength(2);
  });

  it('updates one class, keeping its ID, its clients and the other classes', async () => {
    const res = await apiFetch('PUT', `${url()}/${first.id}`, details({ startTime: '07:00', capacity: 1, location: 'Studio' }), ownerToken);
    expect(res.status).toBe(200);
    expect(slots(res)[0]).toMatchObject({ id: first.id, startTime: '07:00', capacity: 1, location: 'Studio', assignedClients: [clientId] });
    expect(slots(res)[1]).toEqual(second);
  });

  it('applies a coach change to the active schedule', async () => {
    const conn = await connectDb();
    const active = { _id: new mongoose.Types.ObjectId(activeScheduleId) };
    await conn.collection('activeschedules').updateOne(active, {
      $set: { days: [{ dayOfWeek: 1, timeSlots: [{ ...details(), _id: new mongoose.Types.ObjectId(), assignedClients: [] }] }] },
    });
    await apiFetch('PUT', `${url()}/${first.id}`, details({ coachIds: [newCoachId] }), ownerToken);
    expect((await conn.collection('activeschedules').findOne(active))!.days[0].timeSlots[0].coachIds).toEqual([newCoachId]);
  });

  it('refuses a capacity below the number of clients', async () => {
    await apiFetch('POST', `${url()}/${first.id}/clients`, { clientId: secondClientId }, ownerToken);
    const res = await apiFetch('PUT', `${url()}/${first.id}`, details({ capacity: 1 }), ownerToken);
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/Capacity/);
  });

  it('refuses an end time before the start time', async () => {
    expect((await apiFetch('PUT', `${url()}/${first.id}`, details({ endTime: '07:00' }), ownerToken)).status).toBe(400);
  });

  it('deletes only the chosen class', async () => {
    const res = await apiFetch('DELETE', `${url()}/${first.id}`, undefined, ownerToken);
    expect(res.status).toBe(200);
    expect(slots(res)).toEqual([second]);
    expect((await apiFetch('DELETE', `${url()}/${first.id}`, undefined, ownerToken)).status).toBe(404);
  });
});
