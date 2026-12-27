import { z } from "zod";

export const taskStatusSchema = z.enum(["open", "in_progress", "done"]);

const scheduleStartSchema = z.iso.datetime().nullable().optional();
const scheduleDurationSchema = z.number().int().min(1).max(10080).nullable().optional();

export const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).nullable().optional(),
  due_at: z.iso.datetime().nullable().optional(),
  scheduled_at: scheduleStartSchema,
  duration_minutes: scheduleDurationSchema
}).strict().refine(
  (value) => {
    const hasStart = value.scheduled_at !== undefined && value.scheduled_at !== null;
    const hasDuration = value.duration_minutes !== undefined && value.duration_minutes !== null;
    return hasStart === hasDuration;
  },
  {
    message: "A scheduled start time and duration must be provided together.",
    path: ["scheduled_at"]
  }
);

export const searchTasksSchema = z.object({
  query: z.string().trim().min(1).nullable().optional(),
  status: taskStatusSchema.nullable().optional(),
  due_before: z.iso.datetime().nullable().optional(),
  limit: z.preprocess(
    (value) => value ?? 20,
    z.number().int().min(1).max(100)
  )
}).strict();

const optionalIgnoringNull = (schema) => z.preprocess(
  (value) => value === null ? undefined : value,
  schema.optional()
);

export const updateTaskSchema = z.object({
  task_id: z.uuid(),
  title: optionalIgnoringNull(z.string().trim().min(1).max(200)),
  description: z.string().trim().min(1).nullable().optional(),
  status: optionalIgnoringNull(taskStatusSchema),
  due_at: z.iso.datetime().nullable().optional(),
  scheduled_at: scheduleStartSchema,
  duration_minutes: scheduleDurationSchema
}).refine(
  (value) => value.title !== undefined || value.description !== undefined ||
    value.status !== undefined || value.due_at !== undefined ||
    value.scheduled_at !== undefined || value.duration_minutes !== undefined,
  { message: "At least one task field must be provided" }
).strict().refine(
  (value) => {
    const scheduleTouched = value.scheduled_at !== undefined ||
      value.duration_minutes !== undefined;
    if (!scheduleTouched) return true;
    if (value.scheduled_at === null && value.duration_minutes === null) return true;
    return value.scheduled_at !== null && value.scheduled_at !== undefined &&
      value.duration_minutes !== null && value.duration_minutes !== undefined;
  },
  {
    message: "When changing a schedule, provide both its start time and duration, or set both to null to clear it.",
    path: ["scheduled_at"]
  }
);

export const deleteTaskSchema = z.object({
  task_id: z.uuid()
}).strict();
