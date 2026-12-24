import { IBlock } from '@ironlogic4/shared';
import { ProgramDocument } from '../models/Program.js';
import { ProgramAssignment } from '../models/ProgramAssignment.js';
import { ProgramWeekLog } from '../models/ProgramWeekLog.js';

// History writes happen after the change they describe has been saved, so a
// failure here is logged rather than turned into a failed request.

/** Record that clients are now on a program. Clients already on it are left alone. */
export async function recordProgramAssigned(clientIds: string[], programId: string, gymId: string): Promise<void> {
  try {
    const alreadyOnProgram = new Set(
      await ProgramAssignment.distinct('clientId', { clientId: { $in: clientIds }, programId, endedAt: null })
    );
    const changed = clientIds.filter(id => !alreadyOnProgram.has(id));
    if (changed.length === 0) return;

    const now = new Date();
    await ProgramAssignment.updateMany({ clientId: { $in: changed }, endedAt: null }, { endedAt: now });
    await ProgramAssignment.insertMany(changed.map(clientId => ({ clientId, gymId, programId, startedAt: now })));
  } catch (error) {
    console.error(`[PROGRAM_HISTORY] Failed to record assignment to program ${programId}:`, error);
  }
}

/** Record that a client is no longer on any program. */
export async function recordProgramUnassigned(clientId: string): Promise<void> {
  try {
    await ProgramAssignment.updateMany({ clientId, endedAt: null }, { endedAt: new Date() });
  } catch (error) {
    console.error(`[PROGRAM_HISTORY] Failed to record unassignment for client ${clientId}:`, error);
  }
}

/**
 * Record the week a program has just moved to, closing the previous one. Pass
 * finished when the program advanced past its last week and has no current week.
 */
export async function recordProgramWeek(program: ProgramDocument, finished = false): Promise<void> {
  try {
    const { blockIndex, weekIndex } = program.currentProgress;
    const blocks: any[] = program.toObject().blocks;
    const block = blocks[blockIndex];
    const week = block?.weeks[weekIndex];
    const now = new Date();

    const open = await ProgramWeekLog.findOne({ programId: program.id, endedAt: null });
    if (open) {
      if (!finished && week && open.weekId === week._id.toString()) return;
      open.endedAt = now;
      open.days = findWeekDays(blocks, open.weekId);
      await open.save();
    }

    if (finished || !week) return;
    await ProgramWeekLog.create({
      programId: program.id,
      gymId: program.gymId,
      blockIndex,
      weekIndex,
      weekId: week._id.toString(),
      blockName: block.name,
      weekName: week.name,
      startedAt: now,
    });
  } catch (error) {
    console.error(`[PROGRAM_HISTORY] Failed to record week for program ${program.id}:`, error);
  }
}

// Looked up by ID because blocks and weeks can be reordered while a week is running
function findWeekDays(blocks: IBlock[], weekId: string) {
  return blocks.flatMap(block => block.weeks).find((week: any) => week._id.toString() === weekId)?.days;
}
