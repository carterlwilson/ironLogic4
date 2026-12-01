import mongoose, { Document, Schema } from 'mongoose';
import { ClientActivityNote as IClientActivityNote, ACTIVITY_NOTE_MAX_LENGTH } from '@ironlogic4/shared';

export interface ClientActivityNoteDocument extends Omit<IClientActivityNote, 'id'>, Document {}

const clientActivityNoteSchema = new Schema<ClientActivityNoteDocument>(
  {
    userId: {
      type: String,
      ref: 'User',
      required: true,
    },
    activityTemplateId: {
      type: String,
      ref: 'ActivityTemplate',
      required: true,
    },
    gymId: {
      type: String,
      ref: 'Gym',
      required: true,
    },
    note: {
      type: String,
      required: true,
      trim: true,
      maxlength: ACTIVITY_NOTE_MAX_LENGTH,
    },
  },
  {
    timestamps: true,
  }
);

// One note per client per activity template
clientActivityNoteSchema.index({ userId: 1, activityTemplateId: 1 }, { unique: true });

clientActivityNoteSchema.set('toJSON', {
  transform: function (doc, ret) {
    ret.id = ret._id;
    delete (ret as any)._id;
    delete (ret as any).__v;
    return ret;
  },
});

export const ClientActivityNote = mongoose.model<ClientActivityNoteDocument>('ClientActivityNote', clientActivityNoteSchema);
