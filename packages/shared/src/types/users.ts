import { ClientBenchmark } from './clientBenchmarks.js';

export enum UserType {
  ADMIN = 'admin',
  OWNER = 'owner',
  COACH = 'coach',
  CLIENT = 'client'
}

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  userType: UserType;
  password: string;
  gymId?: string;
  gymName?: string;
  programId?: string;
  status?: 'invited' | 'active';
  isGymAdmin?: boolean;  // Coach who can also manage the gym's schedules; missing means a regular coach
  isTrial?: boolean;  // Client on a trial; missing means a regular member
  currentBenchmarks?: ClientBenchmark[];
  historicalBenchmarks?: ClientBenchmark[];
  createdAt: Date;
  updatedAt: Date;
}