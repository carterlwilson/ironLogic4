import mongoose, { Document, Schema } from 'mongoose';
import { IDay } from '@ironlogic4/shared';

export interface ProgramWeekLogDocument extends Document {
  programId: string;
  gymId: string;
  blockIndex: number;
  weekIndex: number;
  weekId: string;
  blockName: string;
  weekName: string;
  startedAt: Date;
  endedAt: Date | null;
  days?: IDay[];
  estimated: boolean;
}

const programWeekLogSchema = new Schema<ProgramWeekLogDocument>(
  {
    programId: { type: String, ref: 'Program', required: true },
    gymId: { type: String, ref: 'Gym', required: true },
    blockIndex: { type: Number, required: true },
    weekIndex: { type: Number, required: true },
    weekId: { type: String, required: true },
    blockName: { type: String, required: true },
    weekName: { type: String, required: true },
    startedAt: { type: Date, required: true },
    // null while this is the program's current week
    endedAt: { type: Date, default: null },
    // Copy of the week's workouts, taken when the week ends because coaches add
    // workouts during the week. Until then, read them from the program.
    days: { type: Schema.Types.Mixed },
    // true when the dates were inferred by the backfill script
    estimated: { type: Boolean, default: false },
  },
  {
    timestamps: true,
  }
);

programWeekLogSchema.index({ programId: 1, startedAt: 1 });
// A program has at most one current week
programWeekLogSchema.index({ programId: 1 }, { unique: true, partialFilterExpression: { endedAt: null } });

export const ProgramWeekLog = mongoose.model<ProgramWeekLogDocument>('ProgramWeekLog', programWeekLogSchema);
