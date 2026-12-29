import mongoose from 'mongoose';
import { apiFetch, getFixture } from '../support/apiClient';
import { connectDb, disconnectDb, createTestUser, deleteTestUser } from '../support/db';
import { BASE_URL } from '../support/constants';

// Invites aren't covered here because sending one emails a real address.

const OWNER = { email: 'test-trial-owner@ironlogic4.test', password: 'TestPassword123!' };
const NEW_CLIENT_EMAILS = ['test-trial-default@ironlogic4.test', 'test-trial-member@ironlogic4.test'];

let gymId: string;
let legacyClientId: string;
let ownerId: string;
let token: string;

const createClient = (email: string, extra: object = {}) =>
  apiFetch('POST', '/api/gym/clients', { email, firstName: 'TEST_Trial', lastName: 'Client', gymId, ...extra }, token);

const listIds = async (query: string): Promise<string[]> => {
  const res = await apiFetch('GET', `/api/gym/clients?limit=100${query}`, undefined, token);
  expect(res.status).toBe(200);
  return res.json.data.map((c: any) => c.id);
};

const deleteNewClients = async () => {
  const conn = await connectDb();
  await conn.collection('users').deleteMany({ email: { $in: NEW_CLIENT_EMAILS } });
};

beforeAll(async () => {
  const fixture = getFixture();
  gymId = fixture.gymId;
  legacyClientId = fixture.userId; // inserted without an isTrial field, like clients from before trials

  ownerId = await createTestUser({ ...OWNER, userType: 'owner' });
  const conn = await connectDb();
  await conn.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(ownerId) }, { $set: { gymId } });

  const login = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(OWNER),
  });
  token = (await login.json()).data.accessToken;
});

beforeEach(deleteNewClients);

afterAll(async () => {
  await deleteNewClients();
  await deleteTestUser(ownerId);
  await disconnectDb();
});

describe('client trial status', () => {
  it('starts new clients on a trial', async () => {
    const res = await createClient(NEW_CLIENT_EMAILS[0]);
    expect(res.status).toBe(201);
    expect(res.json.data.isTrial).toBe(true);
  });

  it('can create someone who is already a member', async () => {
    const res = await createClient(NEW_CLIENT_EMAILS[1], { isTrial: false });
    expect(res.status).toBe(201);
    expect(res.json.data.isTrial).toBe(false);
  });

  it('filters by trial status, counting clients without the field as members', async () => {
    const trialId = (await createClient(NEW_CLIENT_EMAILS[0])).json.data.id;
    const memberId = (await createClient(NEW_CLIENT_EMAILS[1], { isTrial: false })).json.data.id;

    expect(await listIds('&isTrial=true')).toEqual([trialId]);

    const members = await listIds('&isTrial=false');
    expect(members).toEqual(expect.arrayContaining([memberId, legacyClientId]));
    expect(members).not.toContain(trialId);

    expect(await listIds('')).toEqual(expect.arrayContaining([trialId, memberId, legacyClientId]));
  });

  it('converts a trial client to a member, and leaves status alone on other edits', async () => {
    const id = (await createClient(NEW_CLIENT_EMAILS[0])).json.data.id;

    const renamed = await apiFetch('PUT', `/api/gym/clients/${id}`, { lastName: 'Renamed' }, token);
    expect(renamed.json.data.isTrial).toBe(true);

    const converted = await apiFetch('PUT', `/api/gym/clients/${id}`, { isTrial: false }, token);
    expect(converted.status).toBe(200);
    expect(converted.json.data.isTrial).toBe(false);
    expect(await listIds('&isTrial=true')).not.toContain(id);
  });
});
