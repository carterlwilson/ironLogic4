/**
 * Creates the first program history records from what the app already stores:
 * each client's current program, and the weeks of each program in use.
 *
 * Dry run by default; pass --write to save. Uses MONGODB_URI, or
 * MONGODB_PROD_URI with --prod. Safe to rerun: clients and programs that
 * already have history are skipped.
 */
import mongoose from 'mongoose';
import * as dotenv from 'dotenv';
import { UserType } from '@ironlogic4/shared';
import { User } from '../models/User.js';
import { Program } from '../models/Program.js';
import { ProgramAssignment } from '../models/ProgramAssignment.js';
import { ProgramWeekLog } from '../models/ProgramWeekLog.js';

dotenv.config();

const write = process.argv.includes('--write');
const uriName = process.argv.includes('--prod') ? 'MONGODB_PROD_URI' : 'MONGODB_URI';

async function backfill() {
  const mongoUri = process.env[uriName];
  if (!mongoUri) throw new Error(`${uriName} not set in environment`);

  // Without this, connecting would create the new collections even on a dry run
  await mongoose.connect(mongoUri, { autoCreate: false, autoIndex: false });
  console.log(`${write ? 'WRITING to' : 'Dry run on'} ${mongoose.connection.host}/${mongoose.connection.name}\n`);

  const clients = await User.find({ userType: UserType.CLIENT, programId: { $exists: true, $ne: null } })
    .select('gymId programId createdAt')
    .lean<{ _id: mongoose.Types.ObjectId; gymId: string; programId: string; createdAt: Date }[]>();
  const programs = await Program.find({ _id: { $in: [...new Set(clients.map(c => c.programId))] } }).lean();

  const clientsWithHistory = new Set(await ProgramAssignment.distinct('clientId'));
  const programsWithHistory = new Set(await ProgramWeekLog.distinct('programId'));

  const assignments: object[] = [];
  const weekLogs: object[] = [];

  for (const program of programs) {
    const programId = program._id.toString();
    const { startedAt, lastAdvancedAt, completedAt, blockIndex, weekIndex } = program.currentProgress;
    const onProgram = clients.filter(c => c.programId === programId);
    const missing = onProgram.filter(c => !clientsWithHistory.has(c._id.toString()));

    for (const client of missing) {
      assignments.push({
        clientId: client._id.toString(),
        gymId: client.gymId,
        programId,
        startedAt: startedAt && startedAt > client.createdAt ? startedAt : client.createdAt,
        endedAt: null,
        estimated: true,
      });
    }
    console.log(`${program.name}: ${missing.length} of ${onProgram.length} clients need an assignment record`);

    if (!startedAt || completedAt || programsWithHistory.has(programId)) {
      console.log('  weeks: skipped (not running, or already has history)');
      continue;
    }

    const weeks = program.blocks.flatMap((block, b) =>
      block.weeks.map((week: any, w) => ({ block, week, blockIndex: b, weekIndex: w }))
    );
    const current = weeks.findIndex(w => w.blockIndex === blockIndex && w.weekIndex === weekIndex);
    if (current === -1) {
      console.log('  weeks: skipped (current week not found in the program)');
      continue;
    }

    // Only the start of the first and current weeks is known; space the ones between evenly
    const currentStart = lastAdvancedAt ?? startedAt;
    const weekMs = current > 0 ? (currentStart.getTime() - startedAt.getTime()) / current : 0;
    const startOf = (i: number) => (i === current ? currentStart : new Date(startedAt.getTime() + i * weekMs));

    weeks.slice(0, current + 1).forEach(({ block, week, ...position }, i) => {
      const isCurrent = i === current;
      weekLogs.push({
        programId,
        gymId: program.gymId,
        ...position,
        weekId: week._id.toString(),
        blockName: block.name,
        weekName: week.name,
        startedAt: startOf(i),
        endedAt: isCurrent ? null : startOf(i + 1),
        ...(!isCurrent && { days: week.days }),
        estimated: !isCurrent,
      });
      console.log(`  ${block.name} / ${week.name}: from ${startOf(i).toISOString()}${isCurrent ? ' (current)' : ' (estimated)'}`);
    });
  }

  if (write) {
    await ProgramAssignment.createIndexes();
    await ProgramWeekLog.createIndexes();
    await ProgramAssignment.insertMany(assignments);
    await ProgramWeekLog.insertMany(weekLogs);
  }
  console.log(`\n${write ? 'Saved' : 'Would save'} ${assignments.length} assignment and ${weekLogs.length} week records`);
}

backfill()
  .catch(error => {
    console.error('Backfill failed:', error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
