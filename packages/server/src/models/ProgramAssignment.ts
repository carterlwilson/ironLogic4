import mongoose, { Document, Schema } from 'mongoose';

export interface ProgramAssignmentDocument extends Document {
  clientId: string;
  gymId: string;
  programId: string;
  startedAt: Date;
  endedAt: Date | null;
  estimated: boolean;
}

const programAssignmentSchema = new Schema<ProgramAssignmentDocument>(
  {
    clientId: { type: String, ref: 'User', required: true },
    gymId: { type: String, ref: 'Gym', required: true },
    programId: { type: String, ref: 'Program', required: true },
    startedAt: { type: Date, required: true },
    // null while this is the client's current program
    endedAt: { type: Date, default: null },
    // true when startedAt was inferred by the backfill script
    estimated: { type: Boolean, default: false },
  },
  {
    timestamps: true,
  }
);

programAssignmentSchema.index({ clientId: 1, startedAt: 1 });
programAssignmentSchema.index({ gymId: 1, programId: 1 });
// A client has at most one current program
programAssignmentSchema.index({ clientId: 1 }, { unique: true, partialFilterExpression: { endedAt: null } });

export const ProgramAssignment = mongoose.model<ProgramAssignmentDocument>('ProgramAssignment', programAssignmentSchema);
