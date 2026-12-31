import mongoose, { Document, Schema } from 'mongoose';
import { User as IUser, UserType } from '@ironlogic4/shared/types/users';
import { hashPassword, comparePassword } from '../utils/auth.js';
import { clientBenchmarkSchema, ClientBenchmarkDocument } from './ClientBenchmark.js';

export interface UserDocument extends Omit<IUser, 'id' | 'currentBenchmarks' | 'historicalBenchmarks'>, Document {
  currentBenchmarks?: ClientBenchmarkDocument[];
  historicalBenchmarks?: ClientBenchmarkDocument[];
  resetToken?: string;
  resetTokenExpiry?: Date;
  resetTokenUsed?: boolean;
  inviteToken?: string;
  inviteTokenExpiry?: Date;
  inviteTokenUsed?: boolean;
  status?: 'invited' | 'active';
  refreshTokens: Array<{
    token: string;
    createdAt: Date;
    expiresAt: Date;
  }>;
  comparePassword(candidatePassword: string): Promise<boolean>;
}

const userSchema = new Schema<UserDocument>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    firstName: {
      type: String,
      required: true,
      trim: true,
    },
    lastName: {
      type: String,
      required: true,
      trim: true,
    },
    userType: {
      type: String,
      enum: Object.values(UserType),
      required: true,
      default: UserType.CLIENT,
    },
    password: {
      type: String,
      required: true,
      select: false, // Don't include password in queries by default
    },
    gymId: {
      type: String,
      required: false,
    },
    programId: {
      type: String,
      ref: 'Program',
      required: false,
    },
    currentBenchmarks: {
      type: [clientBenchmarkSchema],
      default: [],
      required: false,
    },
    historicalBenchmarks: {
      type: [clientBenchmarkSchema],
      default: [],
      required: false,
    },
    status: {
      type: String,
      enum: ['invited', 'active'],
      default: 'active',
      required: false,
    },
    // Only set on coaches; lets them manage the gym's schedules
    isGymAdmin: {
      type: Boolean,
      required: false,
    },
    // Unset for non-clients and for clients created before trials existed (regular members)
    isTrial: {
      type: Boolean,
      required: false,
    },
    resetToken: {
      type: String,
      select: false, // Don't include reset token in queries by default
      required: false,
    },
    resetTokenExpiry: {
      type: Date,
      select: false, // Don't include expiry in queries by default
      required: false,
    },
    resetTokenUsed: {
      type: Boolean,
      select: false, // Don't include used flag in queries by default
      default: false,
      required: false,
    },
    inviteToken: {
      type: String,
      select: false,
      required: false,
    },
    inviteTokenExpiry: {
      type: Date,
      select: false,
      required: false,
    },
    inviteTokenUsed: {
      type: Boolean,
      select: false,
      default: false,
      required: false,
    },
    refreshTokens: [{
      token: {
        type: String,
        required: true,
      },
      createdAt: {
        type: Date,
        default: Date.now,
      },
      expiresAt: {
        type: Date,
        required: true,
      },
    }],
  },
  {
    timestamps: true, // Automatically adds createdAt and updatedAt
    toJSON: {
      transform: function (doc, ret) {
        ret.id = ret._id;
        delete (ret as any)._id;
        delete (ret as any).__v;
        if (ret.password) delete (ret as any).password; // Never include password in JSON responses
        delete (ret as any).refreshTokens; // Login credentials, never include in JSON responses

        // Transform _id to id for benchmark subdocuments
        if (ret.currentBenchmarks && Array.isArray(ret.currentBenchmarks)) {
          ret.currentBenchmarks = ret.currentBenchmarks.map((benchmark: any) => {
            if (benchmark._id) {
              benchmark.id = benchmark._id;
              delete benchmark._id;
            }
            return benchmark;
          });
        }

        if (ret.historicalBenchmarks && Array.isArray(ret.historicalBenchmarks)) {
          ret.historicalBenchmarks = ret.historicalBenchmarks.map((benchmark: any) => {
            if (benchmark._id) {
              benchmark.id = benchmark._id;
              delete benchmark._id;
            }
            return benchmark;
          });
        }

        return ret;
      },
    },
  }
);

// Pre-save middleware to hash password
userSchema.pre('save', async function (next) {
  // Only hash the password if it has been modified (or is new)
  if (!this.isModified('password')) return next();

  try {
    this.password = await hashPassword(this.password);
    next();
  } catch (error) {
    next(error as Error);
  }
});

// Instance method to compare password
userSchema.methods.comparePassword = async function (
  candidatePassword: string
): Promise<boolean> {
  return comparePassword(candidatePassword, this.password);
};

// Create unique index on email
userSchema.index({ email: 1 }, { unique: true });

// Compound index for gym-scoped queries
userSchema.index({ gymId: 1, userType: 1 });

// Index for sorting by creation date
userSchema.index({ createdAt: -1 });

// Index for program queries
userSchema.index({ programId: 1 });

// Index for token refresh lookups (prevents full collection scan on every refresh)
userSchema.index({ 'refreshTokens.token': 1 });

// NOTE: Do NOT add a TTL index on resetTokenExpiry. MongoDB TTL indexes delete the entire
// document when the indexed field expires — that would silently delete user accounts.
// Token expiry is enforced in application code (passwordReset controller).

export const User = mongoose.model<UserDocument>('User', userSchema);