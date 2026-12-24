import mongoose from 'mongoose';
import { apiFetch, apiFetchNoAuth, getFixture } from '../support/apiClient';
import { connectDb, createTestUser, deleteTestUser, disconnectDb } from '../support/db';

// ── Fixture state ─────────────────────────────────────────────────────────────

const oid = () => new mongoose.Types.ObjectId();
const OWNER_EMAIL = 'test-history-owner@ironlogic4.test';
const NEW_CLIENT_EMAIL = 'test-history-new@ironlogic4.test';
const PASSWORD = 'TestPassword123!';

let gymId: string;
let clientId: string; // the fixture client
let ownerId: string;
let ownerToken: string;
let programA: string; // two blocks: two weeks, then one week
let programB: string;

const week = (name: string, order: number) => ({
  _id: oid(), name, order, activityGroupTargets: [],
  days: [{ _id: oid(), name: `${name} Day 1`, order: 0, activities: [] }],
});

async function insertProgram(name: string): Promise<string> {
  const conn = await connectDb();
  const result = await conn.collection('programs').insertOne({
    name,
    gymId,
    createdBy: ownerId,
    isActive: true,
    blocks: [
      { _id: oid(), name: 'Block 1', order: 0, activityGroupTargets: [], weeks: [week('Week 1', 0), week('Week 2', 1)] },
      { _id: oid(), name: 'Block 2', order: 1, activityGroupTargets: [], weeks: [week('Week 3', 0)] },
    ],
    currentProgress: { blockIndex: 0, weekIndex: 0, startedAt: null, completedAt: null, lastAdvancedAt: null, totalWeeksCompleted: 0 },
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return result.insertedId.toString();
}

async function assignments(id = clientId): Promise<any[]> {
  const conn = await connectDb();
  return conn.collection('programassignments').find({ clientId: id }).sort({ startedAt: 1, _id: 1 }).toArray();
}

async function weekLogs(programId = programA): Promise<any[]> {
  const conn = await connectDb();
  return conn.collection('programweeklogs').find({ programId }).sort({ startedAt: 1, _id: 1 }).toArray();
}

const asOwner = (method: string, path: string, body?: unknown) => apiFetch(method, path, body, ownerToken);

async function assign(programId: string) {
  const res = await asOwner('PATCH', `/api/gym/clients/${clientId}/program`, { programId });
  expect(res.status).toBe(200);
}

async function cleanUp() {
  const conn = await connectDb();
  await conn.collection('programs').deleteMany({ gymId });
  await conn.collection('programassignments').deleteMany({ gymId });
  await conn.collection('programweeklogs').deleteMany({ gymId });
  await conn.collection('users').deleteMany({ email: NEW_CLIENT_EMAIL });
  await conn.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(clientId) }, { $unset: { programId: '' } });
}

beforeAll(async () => {
  ({ gymId, userId: clientId } = getFixture());
  const conn = await connectDb();
  await conn.collection('users').deleteMany({ email: OWNER_EMAIL });
  ownerId = await createTestUser({ email: OWNER_EMAIL, userType: 'owner', password: PASSWORD });
  await conn.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(ownerId) }, { $set: { gymId } });
  const login = await apiFetchNoAuth('POST', '/api/auth/login', { email: OWNER_EMAIL, password: PASSWORD });
  expect(login.status).toBe(200);
  ownerToken = login.json.data.accessToken;
});

beforeEach(async () => {
  await cleanUp();
  programA = await insertProgram('TEST_History_A');
  programB = await insertProgram('TEST_History_B');
});

afterAll(async () => {
  await cleanUp();
  await deleteTestUser(ownerId);
  await disconnectDb();
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('program assignment history', () => {
  it('closes the old record and opens a new one when a client switches programs', async () => {
    await assign(programA);
    await assign(programB);

    const [first, second, ...rest] = await assignments();
    expect(rest).toHaveLength(0);
    expect(first).toMatchObject({ programId: programA, gymId, estimated: false });
    expect(second).toMatchObject({ programId: programB, endedAt: null });
    expect(first.endedAt).toEqual(second.startedAt);
  });

  it('keeps one record when the same program is assigned again or the client is edited', async () => {
    await assign(programA);
    await assign(programA);
    const res = await asOwner('PUT', `/api/gym/clients/${clientId}`, { firstName: 'TEST_Edited', programId: programA });
    expect(res.status).toBe(200);

    expect(await assignments()).toHaveLength(1);
  });

  it('records a program changed through the client edit form', async () => {
    await assign(programA);
    const res = await asOwner('PUT', `/api/gym/clients/${clientId}`, { programId: programB });
    expect(res.status).toBe(200);

    expect((await assignments()).map(a => [a.programId, a.endedAt === null])).toEqual([[programA, false], [programB, true]]);
  });

  it('closes the record when the program is removed', async () => {
    await assign(programA);
    const res = await asOwner('DELETE', `/api/gym/clients/${clientId}/program`);
    expect(res.status).toBe(200);

    const records = await assignments();
    expect(records).toHaveLength(1);
    expect(records[0].endedAt).toBeInstanceOf(Date);
  });

  it('records a new client, and keeps the closed record after they are deleted', async () => {
    const created = await asOwner('POST', '/api/gym/clients', {
      email: NEW_CLIENT_EMAIL, firstName: 'TEST_New', lastName: 'Client', gymId, programId: programA,
    });
    expect(created.status).toBe(201);
    const newId = created.json.data.id;
    expect(await assignments(newId)).toMatchObject([{ programId: programA, endedAt: null }]);

    const deleted = await asOwner('DELETE', `/api/gym/clients/${newId}`);
    expect(deleted.status).toBe(200);
    const records = await assignments(newId);
    expect(records).toHaveLength(1);
    expect(records[0].endedAt).toBeInstanceOf(Date);
  });

  it('assign to all only adds records for clients who change program', async () => {
    const created = await asOwner('POST', '/api/gym/clients', {
      email: NEW_CLIENT_EMAIL, firstName: 'TEST_New', lastName: 'Client', gymId, programId: programB,
    });
    await assign(programA);

    const res = await asOwner('POST', `/api/gym/programs/${programB}/assign-all-clients`);
    expect(res.status).toBe(200);

    expect(await assignments()).toMatchObject([{ programId: programA }, { programId: programB, endedAt: null }]);
    expect(await assignments(created.json.data.id)).toHaveLength(1);
  });
});

describe('program week history', () => {
  const advance = () => asOwner('POST', `/api/gym/programs/${programA}/progress/advance`);
  const jump = (blockIndex: number, weekIndex: number) =>
    asOwner('PUT', `/api/gym/programs/${programA}/progress`, { blockIndex, weekIndex });

  it('opens the first week when assigning starts the program', async () => {
    await assign(programA);
    expect(await weekLogs()).toMatchObject([
      { blockName: 'Block 1', weekName: 'Week 1', blockIndex: 0, weekIndex: 0, endedAt: null, gymId },
    ]);
  });

  it('copies the workouts as they stand when the week ends', async () => {
    await assign(programA);
    const conn = await connectDb();
    await conn.collection('programs').updateOne(
      { _id: new mongoose.Types.ObjectId(programA) },
      { $set: { 'blocks.0.weeks.0.days.0.name': 'Added midweek' } }
    );
    expect((await advance()).status).toBe(200);

    const [first, second] = await weekLogs();
    expect(first.days.map((d: any) => d.name)).toEqual(['Added midweek']);
    expect(first.endedAt).toEqual(second.startedAt);
    expect(second).toMatchObject({ weekName: 'Week 2', endedAt: null });
    expect(second.days).toBeUndefined();
  });

  it('closes the last week when the program is finished, and logs a rerun separately', async () => {
    await assign(programA);
    await advance();
    await advance();
    expect((await advance()).json.message).toBe('Program completed successfully');
    let logs = await weekLogs();
    expect(logs.map(l => l.weekName)).toEqual(['Week 1', 'Week 2', 'Week 3']);
    expect(logs.every(l => l.endedAt !== null)).toBe(true);

    expect((await jump(0, 0)).status).toBe(200);
    logs = await weekLogs();
    expect(logs.map(l => l.weekName)).toEqual(['Week 1', 'Week 2', 'Week 3', 'Week 1']);
    expect(logs[3].endedAt).toBeNull();
  });

  it('logs jumping back, but not setting the week it is already on', async () => {
    await assign(programA);
    await jump(0, 1);
    await jump(0, 1);
    await jump(0, 0);
    expect((await weekLogs()).map(l => l.weekName)).toEqual(['Week 1', 'Week 2', 'Week 1']);
  });
});
