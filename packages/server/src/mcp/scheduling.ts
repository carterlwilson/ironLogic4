import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  ActivityType, BenchmarkType, UserType,
  CreateActivityGroupSchema, CreateActivityTemplateSchema, CreateBenchmarkTemplateSchema, CreateProgramSchema, CreateScheduleTemplateSchema,
  JumpToWeekSchema, ScheduleDaySchema, SubmitClassAttendanceSchema, TimeSlotSchema,
  UpdateActivityGroupSchema, UpdateActivityTemplateSchema, UpdateBenchmarkTemplateSchema, UpdateClientSchema, UpdateProgramSchema,
  UpdateScheduleTemplateSchema, UpdateTimeslotAssignmentSchema,
} from '@ironlogic4/shared';

const id = z.string().min(1).refine(value => value !== '.' && value !== '..', 'Invalid ID');
const enrollment = { id, timeslotId: id, clientId: id };
const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const paging = { page: z.number().int().min(1).optional(), limit: z.number().int().min(1).max(100).optional() };
const list = { gymId: objectId.optional(), search: z.string().optional(), ...paging };
const attendanceRange = { from: date, to: date, groupBy: z.enum(['week', 'month']).optional(), gymId: objectId.optional() };
const person = {
  email: z.string().trim().email(),
  firstName: z.string().trim().min(1).max(50),
  lastName: z.string().trim().min(1).max(50),
};
// assignedClients is required here because the API treats a missing list as an empty class.
const scheduleDays = z.array(ScheduleDaySchema.extend({
  timeSlots: z.array(TimeSlotSchema.innerType().extend({ assignedClients: z.array(objectId) })),
}));
const slots = 'dayOfWeek is 0 for Sunday through 6 for Saturday. Times are HH:mm. Any unique string works as the id of a new timeslot.';
const adminCreate = 'gymId is required for admins; other callers always use their own gym.';
const permanent = "State exactly what will be lost and get the user's explicit confirmation first. This cannot be undone. Never invent IDs.";
const adminGym = 'Admins may filter by gymId; other callers are limited to their own gym.';
const resolve = 'Resolve IDs from lookup results or explicit user input; never invent IDs. Clarify ambiguous clients and timeslots by location or coach before writing. Clarify recurring versus current-week enrollment. Confirm the details with the user before creating, updating, or deleting anything. Report success only when the API returns success: true.';
const privateFields = new Set(['password', 'refreshTokens', 'refreshToken', 'accessToken', 'resetToken', 'resetTokenExpiry', 'resetTokenUsed', 'inviteToken', 'inviteTokenExpiry', 'inviteTokenUsed', 'generatedPassword', 'temporaryPassword']);

function publicResponse(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(publicResponse);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) => !privateFields.has(key)).map(([key, entry]) => [key, publicResponse(entry)]));
  }
  return value;
}

export const schedulingOperations = [
  {
    name: 'searchClients', method: 'GET', path: '/api/gym/clients',
    schema: z.object({ search: z.string().optional(), page: z.number().int().min(1).optional(), limit: z.number().int().min(1).max(100).optional() }).strict(),
    description: 'Search clients by first name, last name, or email. Paginate when necessary. Clarify multiple matches. This does not identify the authenticated caller.',
  },
  {
    name: 'listScheduleTemplates', method: 'GET', path: '/api/gym/schedules/templates',
    schema: z.object({ gymId: id.optional(), coachId: id.optional() }).strict(),
    description: 'List recurring schedule templates with days and timeslot IDs. These schedule IDs are only for template enrollment. Coaches see their assigned schedules.',
  },
  {
    name: 'listAvailableSchedules', method: 'GET', path: '/api/gym/schedules/available',
    schema: z.object({}).strict(),
    description: 'Returns {success, data: [...]} with active schedules. data[].id is the active schedule ID; gymId and templateId are populated objects, not active IDs. Use days[].timeSlots[].id for timeslotId. Match dayOfWeek and startTime; clarify location or coach when simultaneous slots match. assignedClients contains client IDs; isUserAssigned describes the authenticated caller. Availability is a snapshot. No timezone or class date is supplied; do not infer future-week support.',
  },
  ...(['Template', 'Active'] as const).flatMap(kind => {
    const path = `/api/gym/schedules/${kind === 'Template' ? 'templates' : 'active'}/{id}/timeslots/{timeslotId}/clients`;
    const description = `Use a ${kind === 'Template' ? 'template schedule ID for recurring' : 'data[].id active schedule ID for current-week'} enrollment. ${resolve}`;
    return [
      { name: `addClientTo${kind}Timeslot`, method: 'POST', path, schema: z.object(enrollment).strict(), description: `Add a client. ${description}` },
      { name: `removeClientFrom${kind}Timeslot`, method: 'DELETE', path: `${path}/{clientId}`, schema: z.object(enrollment).strict(), description: `Remove a client. ${description}` },
    ];
  }),
  {
    name: 'getClient', method: 'GET', path: '/api/gym/clients/{id}',
    schema: z.object({ id: objectId }).strict(),
    description: 'Get one client, including current and historical benchmarks and the full assigned program.',
  },
  {
    name: 'createClient', method: 'POST', path: '/api/gym/clients',
    schema: z.object({ ...person, gymId: objectId, programId: objectId.optional(), isTrial: z.boolean().optional() }).strict(),
    description: `Create a client account. New clients start on a trial; send isTrial false for someone who is already a member. Take gymId from an existing client or coach in the caller's gym. programId comes from listPrograms. No email is sent and no password is returned: tell the user that the new client must use Forgot Password to set one. ${resolve}`,
  },
  {
    name: 'updateClient', method: 'PUT', path: '/api/gym/clients/{id}',
    schema: z.object({ id: objectId, email: person.email.optional(), firstName: person.firstName.optional(), lastName: person.lastName.optional(), programId: objectId.optional(), isTrial: z.boolean().optional() }).strict(),
    description: `Update a client's name, login email, assigned program, or trial status. Send isTrial false when a trial client signs up as a member. Assigning a program that has not started also starts it. Send only the fields that change. Cannot change gym or password; use removeClientProgram to remove a program. ${resolve}`,
  },
  {
    name: 'inviteClient', method: 'POST', path: '/api/gym/clients/invite',
    schema: z.object({ email: person.email, programId: objectId.optional(), isTrial: z.boolean().optional() }).strict(),
    description: `Email a new client an invitation to create their own account in the caller's gym. Sends a real email immediately. Inviting a pending address again sends a new link. New clients start on a trial; send isTrial false for someone who is already a member. ${resolve}`,
  },
  {
    name: 'replaceClientBenchmarks', method: 'PUT', path: '/api/gym/clients/{id}',
    schema: z.object({ id: objectId, currentBenchmarks: UpdateClientSchema.shape.currentBenchmarks, historicalBenchmarks: UpdateClientSchema.shape.historicalBenchmarks }).strict(),
    description: `Add, edit, move, or remove a client's benchmarks. Each list sent replaces that entire list, so anything left out is deleted: call getClient first and send back every benchmark that should remain. Omit a list to leave it unchanged. ${resolve}`,
  },
  {
    name: 'removeClientProgram', method: 'DELETE', path: '/api/gym/clients/{id}/program',
    schema: z.object({ id: objectId }).strict(),
    description: `Remove a client's assigned program. The program itself is not deleted. ${resolve}`,
  },
  {
    name: 'deleteClient', method: 'DELETE', path: '/api/gym/clients/{id}',
    schema: z.object({ id: objectId }).strict(),
    description: `Permanently delete a client account, its benchmarks, and its schedule assignments. ${permanent}`,
  },
  {
    name: 'createCoach', method: 'POST', path: '/api/gym/coaches',
    schema: z.object({ ...person, gymId: objectId.optional() }).strict(),
    description: `Create a coach account. Owners and admins only. ${adminCreate} No email is sent and no password is returned: tell the user that the new coach must use Forgot Password to set one. ${resolve}`,
  },
  {
    name: 'updateCoach', method: 'PUT', path: '/api/gym/coaches/{id}',
    schema: z.object({ id: objectId, email: person.email.optional(), firstName: person.firstName.optional(), lastName: person.lastName.optional() }).strict(),
    description: `Update a coach's name or login email. Owners and admins only. Send only the fields that change. ${resolve}`,
  },
  {
    name: 'deleteCoach', method: 'DELETE', path: '/api/gym/coaches/{id}',
    schema: z.object({ id: objectId }).strict(),
    description: `Permanently delete a coach account. Owners and admins only. Fails while the coach is assigned to an active schedule. ${permanent}`,
  },
  {
    name: 'createScheduleTemplate', method: 'POST', path: '/api/gym/schedules/templates',
    schema: z.object({ ...CreateScheduleTemplateSchema.shape, days: scheduleDays.optional(), gymId: objectId.optional() }).strict(),
    description: `Create the gym's recurring schedule template. Owners, admins and gym admin coaches only. A gym can have only one. ${adminCreate} ${slots} ${resolve}`,
  },
  {
    name: 'updateScheduleTemplate', method: 'PUT', path: '/api/gym/schedules/templates/{id}',
    schema: z.object({ id: objectId, ...UpdateScheduleTemplateSchema.shape, days: scheduleDays.min(1).optional() }).strict(),
    description: `Update the recurring schedule: name, description, or its classes. Owners, admins and gym admin coaches only. days replaces the entire schedule, so any day, timeslot, or assigned client left out is removed: call listScheduleTemplates first and send back everything that should remain. Timeslot IDs change after a save. Changes reach the current week on the next reset, except coach changes, which apply immediately. To only enroll or remove a client, use the timeslot client tools instead. ${slots} ${resolve}`,
  },
  {
    name: 'deleteScheduleTemplate', method: 'DELETE', path: '/api/gym/schedules/templates/{id}',
    schema: z.object({ id: objectId }).strict(),
    description: `Permanently delete the recurring schedule template. Owners and admins only. Fails while an active schedule uses it. ${permanent}`,
  },
  {
    name: 'createActiveSchedule', method: 'POST', path: '/api/gym/schedules/active',
    schema: z.object({ gymId: objectId.optional() }).strict(),
    description: `Create the current-week schedule from the gym's template. Owners, admins and gym admin coaches only. Fails if one already exists. ${adminCreate}`,
  },
  {
    name: 'updateActiveTimeslot', method: 'PUT', path: '/api/gym/schedules/active/{id}/timeslots/{timeslotId}',
    schema: z.object({ id: objectId, timeslotId: objectId, ...UpdateTimeslotAssignmentSchema.shape }).strict(),
    description: `Change the coaches and location of one current-week class, for example to set a substitute. Owners, admins and gym admin coaches only. Both are required and replace the current values. ${resolve}`,
  },
  {
    name: 'resetActiveSchedule', method: 'POST', path: '/api/gym/schedules/active/{id}/reset',
    schema: z.object({ id: objectId }).strict(),
    description: `Reset the current week to match the template, discarding every current-week sign-up, removal, and substitute. Owners and admins only. ${permanent}`,
  },
  {
    name: 'deleteActiveSchedule', method: 'DELETE', path: '/api/gym/schedules/active/{id}',
    schema: z.object({ id: objectId }).strict(),
    description: `Permanently delete the current-week schedule and its sign-ups. ${permanent}`,
  },
  {
    name: 'submitClassAttendance', method: 'PUT', path: '/api/gym/attendance/class',
    schema: SubmitClassAttendanceSchema.extend({ timeslotId: objectId }).strict(),
    description: `Record attendance for one class. timeslotId is an active schedule timeslot ID and date must fall on that class's weekday. The entries replace the whole record for that class and date, so call getClassAttendance first and include everyone. Clients who are not enrolled count as walk-ins. ${resolve}`,
  },
  {
    name: 'createProgram', method: 'POST', path: '/api/gym/programs',
    schema: CreateProgramSchema.strict(),
    description: `Create an empty training program; add its contents with updateProgram. Take gymId from an existing record in the caller's gym. ${resolve}`,
  },
  {
    name: 'updateProgram', method: 'PUT', path: '/api/gym/programs/{id}',
    schema: UpdateProgramSchema.extend({ id: objectId }).strict(),
    description: `Update a program's name, description, active state, or contents. blocks replaces all contents, so anything left out is removed: call getProgram first and send back everything that should remain. Send each existing block, week, day, and activity id as _id to keep it, and omit _id for new ones. Clients on the program see changes immediately. ${resolve}`,
  },
  {
    name: 'deleteProgram', method: 'DELETE', path: '/api/gym/programs/{id}',
    schema: z.object({ id: objectId }).strict(),
    description: 'Deactivate a program. It can be restored with updateProgram by setting isActive to true. Confirm with the user first.',
  },
  {
    name: 'assignProgramToAllClients', method: 'POST', path: '/api/gym/programs/{id}/assign-all-clients',
    schema: z.object({ id: objectId }).strict(),
    description: "Assign a program to every client in its gym, replacing each client's current program. Owners and admins only. This cannot be undone in bulk: state the effect and get the user's explicit confirmation first.",
  },
  {
    name: 'setProgramProgress', method: 'PUT', path: '/api/gym/programs/{id}/progress',
    schema: JumpToWeekSchema.extend({ id: objectId }).strict(),
    description: `Move a program to a specific week for everyone on it. blockIndex and weekIndex start at 0. ${resolve}`,
  },
  {
    name: 'advanceProgramWeek', method: 'POST', path: '/api/gym/programs/{id}/progress/advance',
    schema: z.object({ id: objectId }).strict(),
    description: `Move a started program to its next week for everyone on it. Advancing past the last week completes it. ${resolve}`,
  },
  {
    name: 'createActivityTemplate', method: 'POST', path: '/api/gym/activity-templates',
    schema: CreateActivityTemplateSchema.strict(),
    description: `Create an activity for use in programs. Take gymId from an existing record in the caller's gym. groupId comes from listActivityGroups. ${resolve}`,
  },
  {
    name: 'updateActivityTemplate', method: 'PUT', path: '/api/gym/activity-templates/{id}',
    schema: UpdateActivityTemplateSchema.extend({ id: objectId }).strict(),
    description: `Update an activity. Send only the fields that change. ${resolve}`,
  },
  {
    name: 'deleteActivityTemplate', method: 'DELETE', path: '/api/gym/activity-templates/{id}',
    schema: z.object({ id: objectId }).strict(),
    description: `Permanently delete an activity. Programs that use it are not updated and will show it as unknown. ${permanent}`,
  },
  {
    name: 'createActivityGroup', method: 'POST', path: '/api/gym/activity-groups',
    schema: CreateActivityGroupSchema.strict(),
    description: `Create an activity group. Owners and admins only. Take gymId from an existing record in the caller's gym. ${resolve}`,
  },
  {
    name: 'updateActivityGroup', method: 'PUT', path: '/api/gym/activity-groups/{id}',
    schema: UpdateActivityGroupSchema.extend({ id: objectId }).strict(),
    description: `Update an activity group. Owners and admins only. Send only the fields that change. ${resolve}`,
  },
  {
    name: 'deleteActivityGroup', method: 'DELETE', path: '/api/gym/activity-groups/{id}',
    schema: z.object({ id: objectId }).strict(),
    description: `Permanently delete an activity group and remove it from its activities. Owners and admins only. ${permanent}`,
  },
  {
    name: 'createBenchmarkTemplate', method: 'POST', path: '/api/gym/benchmark-templates',
    schema: CreateBenchmarkTemplateSchema.innerType().strict(),
    description: `Create a benchmark definition in the caller's gym. weight needs templateRepMaxes; distance needs templateTimeSubMaxes and distanceUnit; time needs templateDistanceSubMaxes and distanceUnit. ${resolve}`,
  },
  {
    name: 'updateBenchmarkTemplate', method: 'PUT', path: '/api/gym/benchmark-templates/{id}',
    schema: UpdateBenchmarkTemplateSchema.extend({ id: objectId }).strict(),
    description: `Update a benchmark definition. Each rep-max or sub-max list sent replaces the entire list: include every existing entry with its id, because client results and programs refer to those IDs. ${resolve}`,
  },
  {
    name: 'deleteBenchmarkTemplate', method: 'DELETE', path: '/api/gym/benchmark-templates/{id}',
    schema: z.object({ id: objectId }).strict(),
    description: `Permanently delete a benchmark definition. Client results and programs that use it are not updated. ${permanent}`,
  },
  {
    name: 'listCoaches', method: 'GET', path: '/api/gym/coaches',
    schema: z.object(list).strict(),
    description: `List coaches, optionally searching by name or email. ${adminGym}`,
  },
  {
    name: 'listActivityGroups', method: 'GET', path: '/api/gym/activity-groups',
    schema: z.object(list).strict(),
    description: `List activity groups, which categorize activity templates. search matches whole words. ${adminGym}`,
  },
  {
    name: 'listActivityTemplates', method: 'GET', path: '/api/gym/activity-templates',
    schema: z.object({ ...list, type: z.nativeEnum(ActivityType).optional(), groupId: id.optional() }).strict(),
    description: `List the activities used to build programs. Resolves activityTemplateId values in programs. search matches whole words. ${adminGym}`,
  },
  {
    name: 'listBenchmarkTemplates', method: 'GET', path: '/api/gym/benchmark-templates',
    schema: z.object({ ...list, type: z.nativeEnum(BenchmarkType).optional(), tags: z.string().optional() }).strict(),
    description: `List benchmark definitions. Resolves templateId and rep-max or sub-max IDs in client benchmarks. tags is comma-separated. search matches whole words. ${adminGym}`,
  },
  {
    name: 'listPrograms', method: 'GET', path: '/api/gym/programs',
    schema: z.object({ ...list, createdBy: objectId.optional() }).strict(),
    description: `List training programs without their workout contents; use getProgram for those. ${adminGym}`,
  },
  {
    name: 'getProgram', method: 'GET', path: '/api/gym/programs/{id}',
    schema: z.object({ id: objectId }).strict(),
    description: 'Get one program with all of its blocks, weeks, days, and activities.',
  },
  {
    name: 'getProgramProgress', method: 'GET', path: '/api/gym/programs/{id}/progress',
    schema: z.object({ id: objectId }).strict(),
    description: 'Get a program with its current block, current week, and completion percentage.',
  },
  {
    name: 'getClassAttendance', method: 'GET', path: '/api/gym/attendance/class',
    schema: z.object({ timeslotId: objectId, date }).strict(),
    description: 'Get attendance records for one class. timeslotId is an active schedule timeslot ID from listAvailableSchedules. Coaches can only read classes they coach.',
  },
  {
    name: 'getAttendanceSummary', method: 'GET', path: '/api/gym/attendance/summary',
    schema: z.object({ ...attendanceRange, search: z.string().optional(), ...paging }).strict(),
    description: 'Summarize attendance for each client in a gym over an inclusive date range, grouped by week or month. gymId is required for admins and ignored for other callers.',
  },
  {
    name: 'getClientAttendance', method: 'GET', path: '/api/gym/attendance/clients/{clientId}',
    schema: z.object({ clientId: objectId, from: date, to: date, groupBy: attendanceRange.groupBy }).strict(),
    description: "Get one client's attendance records and summary over an inclusive date range.",
  },
  {
    name: 'listGyms', method: 'GET', path: '/api/admin/gyms',
    schema: z.object({ search: z.string().optional(), ownerId: objectId.optional(), ...paging }).strict(),
    description: 'List all gyms. Admin callers only.',
  },
  {
    name: 'listUsers', method: 'GET', path: '/api/admin/users',
    schema: z.object({ search: z.string().optional(), role: z.nativeEnum(UserType).optional(), ...paging }).strict(),
    description: 'List users of every role across all gyms. Admin callers only.',
  },
  {
    name: 'getMySchedule', method: 'GET', path: '/api/gym/schedules/my-schedule',
    schema: z.object({}).strict(),
    description: 'List the active timeslots in which the authenticated caller is enrolled as a participant.',
  },
  {
    name: 'getMyBenchmarks', method: 'GET', path: '/api/me/benchmarks',
    schema: z.object({}).strict(),
    description: "Get the authenticated caller's own benchmarks. Client and coach callers only; use getClient for another person's.",
  },
  {
    name: 'getMyBenchmarkProgress', method: 'GET', path: '/api/me/benchmarks/{templateId}/progress',
    schema: z.object({ templateId: objectId, startDate: date.optional(), endDate: date.optional(), limit: z.number().int().min(1).optional() }).strict(),
    description: "Get the authenticated caller's own history for one benchmark template. Client and coach callers only.",
  },
  {
    name: 'getMyCurrentWeekWorkouts', method: 'GET', path: '/api/me/workouts/current-week',
    schema: z.object({}).strict(),
    description: "Get the current week of the authenticated caller's own program, with calculated weights and personal notes. Client and coach callers only.",
  },
];

export function createSchedulingServer(baseUrl: string, token: string, request: typeof fetch = fetch) {
  const origin = new URL(baseUrl);
  if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))) {
    throw new Error('MCP API URL must use HTTPS or local HTTP');
  }
  if (origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') {
    throw new Error('MCP API URL must be an origin without credentials');
  }
  const server = new McpServer({ name: 'ironlogic4-scheduling', version: '1.0.0' }, { instructions: resolve });
  for (const operation of schedulingOperations) {
    server.registerTool(operation.name, {
      description: operation.description,
      inputSchema: operation.schema,
      annotations: {
        readOnlyHint: operation.method === 'GET',
        destructiveHint: operation.method !== 'GET',
        idempotentHint: false,
        openWorldHint: false,
      },
    }, async raw => {
      const validation = operation.schema.safeParse(raw);
      if (!validation.success) {
        return { isError: true, content: [{ type: 'text', text: 'Invalid tool arguments' }] };
      }
      const args = validation.data as Record<string, unknown>;
      const path = operation.path.replace(/\{(\w+)\}/g, (_, key: string) => encodeURIComponent(String(args[key])));
      const url = new URL(path, origin);
      const rest = Object.entries(args).filter(([key]) => !operation.path.includes(`{${key}}`));
      if (operation.method === 'GET') {
        for (const [key, value] of rest) url.searchParams.set(key, String(value));
      }
      try {
        const response = await request(url, {
          method: operation.method,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          ...(['POST', 'PUT'].includes(operation.method) ? { body: JSON.stringify(Object.fromEntries(rest)) } : {}),
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        });
        const body = await response.json();
        if (!body || typeof body !== 'object' || typeof body.success !== 'boolean') {
          return { isError: true, content: [{ type: 'text', text: 'Backend returned an invalid API response' }] };
        }
        const safeBody = publicResponse(body) as Record<string, unknown>;
        return {
          isError: !response.ok || body.success !== true,
          content: [{ type: 'text', text: JSON.stringify(safeBody) }],
          structuredContent: safeBody,
        };
      } catch {
        return { isError: true, content: [{ type: 'text', text: 'Backend request failed. For any change, the outcome may be unknown; check the current data before retrying.' }] };
      }
    });
  }
  return server;
}
