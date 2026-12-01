import mongoose from 'mongoose';
import { apiFetch, getFixture } from '../support/apiClient';
import { connectDb, disconnectDb } from '../support/db';

// ── Fixture state ─────────────────────────────────────────────────────────────

const oid = () => new mongoose.Types.ObjectId();

let userId: string;
let gymId: string;
let templateId: string;          // in the fixture gym, used on two days of the program
let otherTemplateId: string;     // in the fixture gym, used once
let otherGymTemplateId: string;  // belongs to a different gym
let programId: mongoose.Types.ObjectId;

async function insertActivityTemplate(name: string, templateGymId: string): Promise<string> {
  const conn = await connectDb();
  const result = await conn.collection('activitytemplates').insertOne({
    name,
    notes: 'Coach template note',
    type: 'other',
    gymId: templateGymId,
    createdBy: userId,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return result.insertedId.toString();
}

function activity(activityTemplateId: string, order: number) {
  return { _id: oid(), activityTemplateId, type: 'other', order };
}

async function getWorkoutActivities(): Promise<any[]> {
  const res = await apiFetch('GET', '/api/me/workouts/current-week');
  expect(res.status).toBe(200);
  return res.json.data.currentWeek.days.flatMap((d: any) => d.activities);
}

async function clearNotes(): Promise<void> {
  const conn = await connectDb();
  await conn.collection('clientactivitynotes').deleteMany({ userId });
}

beforeAll(async () => {
  ({ userId, gymId } = getFixture());

  templateId = await insertActivityTemplate('TEST_Note_Activity', gymId);
  otherTemplateId = await insertActivityTemplate('TEST_Note_Other_Activity', gymId);
  otherGymTemplateId = await insertActivityTemplate('TEST_Note_OtherGym_Activity', oid().toString());

  const conn = await connectDb();
  programId = oid();
  await conn.collection('programs').insertOne({
    _id: programId,
    name: 'TEST_Note_Program',
    gymId,
    createdBy: userId,
    isActive: true,
    blocks: [{
      _id: oid(),
      name: 'Block 1',
      order: 0,
      activityGroupTargets: [],
      weeks: [{
        _id: oid(),
        name: 'Week 1',
        order: 0,
        activityGroupTargets: [],
        days: [
          { _id: oid(), name: 'Day 1', order: 0, activities: [activity(templateId, 0), activity(otherTemplateId, 1)] },
          { _id: oid(), name: 'Day 2', order: 1, activities: [activity(templateId, 0)] },
        ],
      }],
    }],
    currentProgress: { blockIndex: 0, weekIndex: 0, totalWeeksCompleted: 0, startedAt: new Date() },
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await conn.collection('users').updateOne(
    { _id: new mongoose.Types.ObjectId(userId) },
    { $set: { programId: programId.toString() } }
  );
});

afterAll(async () => {
  const conn = await connectDb();
  await clearNotes();
  await conn.collection('users').updateOne(
    { _id: new mongoose.Types.ObjectId(userId) },
    { $unset: { programId: '' } }
  );
  await conn.collection('programs').deleteOne({ _id: programId });
  await conn.collection('activitytemplates').deleteMany({
    _id: { $in: [templateId, otherTemplateId, otherGymTemplateId].map((id) => new mongoose.Types.ObjectId(id)) },
  });
  await disconnectDb();
});

beforeEach(clearNotes);

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('PUT /api/me/activity-notes/:activityTemplateId', () => {
  it('creates a note and returns it', async () => {
    const res = await apiFetch('PUT', `/api/me/activity-notes/${templateId}`, { note: '  Seat height 4  ' });
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ activityTemplateId: templateId, note: 'Seat height 4' });
  });

  it('replaces an existing note rather than adding a second one', async () => {
    await apiFetch('PUT', `/api/me/activity-notes/${templateId}`, { note: 'first' });
    const res = await apiFetch('PUT', `/api/me/activity-notes/${templateId}`, { note: 'second' });
    expect(res.status).toBe(200);
    expect(res.json.data.note).toBe('second');

    const conn = await connectDb();
    expect(await conn.collection('clientactivitynotes').countDocuments({ userId, activityTemplateId: templateId })).toBe(1);
  });

  it('deletes the note when given an empty note', async () => {
    await apiFetch('PUT', `/api/me/activity-notes/${templateId}`, { note: 'temporary' });
    const res = await apiFetch('PUT', `/api/me/activity-notes/${templateId}`, { note: '   ' });
    expect(res.status).toBe(200);
    expect(res.json.data.note).toBe('');

    const conn = await connectDb();
    expect(await conn.collection('clientactivitynotes').countDocuments({ userId })).toBe(0);
  });

  it('rejects a note over 500 characters', async () => {
    const res = await apiFetch('PUT', `/api/me/activity-notes/${templateId}`, { note: 'x'.repeat(501) });
    expect(res.status).toBe(400);
  });

  it('rejects a missing note field', async () => {
    const res = await apiFetch('PUT', `/api/me/activity-notes/${templateId}`, {});
    expect(res.status).toBe(400);
  });

  it('returns 404 for a template in another gym', async () => {
    const res = await apiFetch('PUT', `/api/me/activity-notes/${otherGymTemplateId}`, { note: 'nope' });
    expect(res.status).toBe(404);
  });

  it('returns 404 for an invalid template id', async () => {
    const res = await apiFetch('PUT', '/api/me/activity-notes/not-an-id', { note: 'nope' });
    expect(res.status).toBe(404);
  });
});

describe('GET /api/me/workouts/current-week clientNote', () => {
  it('returns the note on every occurrence of the activity and nowhere else', async () => {
    await apiFetch('PUT', `/api/me/activity-notes/${templateId}`, { note: 'Use the wide grip' });

    const activities = await getWorkoutActivities();
    const withTemplate = activities.filter((a) => a.activityTemplateId === templateId);
    const withOther = activities.filter((a) => a.activityTemplateId === otherTemplateId);

    expect(withTemplate).toHaveLength(2);
    withTemplate.forEach((a) => expect(a.clientNote).toBe('Use the wide grip'));
    withOther.forEach((a) => expect(a.clientNote).toBeUndefined());
    // Coach template notes are untouched
    withTemplate.forEach((a) => expect(a.templateNotes).toBe('Coach template note'));
  });

  it('omits clientNote once the note is cleared', async () => {
    await apiFetch('PUT', `/api/me/activity-notes/${templateId}`, { note: 'gone soon' });
    await apiFetch('PUT', `/api/me/activity-notes/${templateId}`, { note: '' });

    const activities = await getWorkoutActivities();
    activities.forEach((a) => expect(a.clientNote).toBeUndefined());
  });
});
