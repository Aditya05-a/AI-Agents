import {
  createTaskSchema,
  deleteTaskSchema,
  searchTasksSchema,
  updateTaskSchema
} from "../schemas/tasks.js";

function invalidInput(error) {
  const details = error.issues.map((issue) => {
    const field = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    return `${field}${issue.message}`;
  });

  return { status: "invalid_input", message: details.join("; ") };
}

function parse(schema, input) {
  const result = schema.safeParse(input);
  return result.success
    ? { data: result.data }
    : { error: invalidInput(result.error) };
}

function taskSummary(task) {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    dueAt: task.dueAt,
    scheduledAt: task.scheduledAt,
    durationMinutes: task.durationMinutes
  };
}

async function checkSchedule(repository, confirmScheduleConflict, task, excludeTaskId) {
  if (!task.scheduledAt || !task.durationMinutes) {
    return { allowed: true, conflicts: [] };
  }

  const matchingTasks = await repository.findScheduleConflicts(
    task.scheduledAt,
    task.durationMinutes,
    excludeTaskId
  );
  if (matchingTasks.length === 0) {
    return { allowed: true, conflicts: [] };
  }

  const conflicts = matchingTasks.slice(0, 5).map(taskSummary);
  const hasMore = matchingTasks.length > conflicts.length;
  if (typeof confirmScheduleConflict !== "function") {
    return {
      allowed: false,
      result: {
        status: "schedule_conflict",
        message: "The proposed schedule overlaps with an existing task.",
        conflicts,
        has_more: hasMore
      }
    };
  }

  const confirmed = await confirmScheduleConflict({
    proposed: taskSummary(task),
    conflicts,
    hasMore
  });
  return confirmed
    ? { allowed: true, conflicts, hasMore }
    : {
      allowed: false,
      result: {
        status: "cancelled",
        message: "The task was not saved because its schedule overlaps with another task.",
        conflicts,
        has_more: hasMore
      }
    };
}

function scheduleConflictInfo(decision) {
  return decision.conflicts.length > 0
    ? { schedule_conflicts: decision.conflicts, has_more_conflicts: decision.hasMore }
    : {};
}

export function createTaskService(repository, { confirmScheduleConflict } = {}) {
  return {
    async create(input) {
      const parsed = parse(createTaskSchema, input);
      if (parsed.error) return parsed.error;

      const {
        title,
        description,
        due_at: dueAt,
        scheduled_at: scheduledAt,
        duration_minutes: durationMinutes
      } = parsed.data;
      const data = {
        title,
        description: description ?? null,
        dueAt: dueAt ? new Date(dueAt) : null,
        scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
        durationMinutes: durationMinutes ?? null
      };
      const decision = await checkSchedule(
        repository,
        confirmScheduleConflict,
        data
      );
      if (!decision.allowed) return decision.result;

      const task = await repository.create(data);

      return {
        status: "created",
        task: taskSummary(task),
        ...scheduleConflictInfo(decision)
      };
    },

    async search(input) {
      const parsed = parse(searchTasksSchema, input);
      if (parsed.error) return parsed.error;

      const { query, status, due_before: dueBefore, limit } = parsed.data;
      const tasks = await repository.search({
        query,
        status,
        dueBefore: dueBefore ? new Date(dueBefore) : undefined,
        limit
      });

      return {
        status: "ok",
        tasks: tasks.slice(0, limit).map(taskSummary),
        has_more: tasks.length > limit
      };
    },

    async update(input) {
      const parsed = parse(updateTaskSchema, input);
      if (parsed.error) return parsed.error;

      const {
        task_id: id,
        due_at: dueAt,
        scheduled_at: scheduledAt,
        duration_minutes: durationMinutes,
        ...fields
      } = parsed.data;
      const data = {
        ...fields,
        ...(dueAt !== undefined ? { dueAt: dueAt === null ? null : new Date(dueAt) } : {}),
        ...(scheduledAt !== undefined
          ? { scheduledAt: scheduledAt === null ? null : new Date(scheduledAt) }
          : {}),
        ...(durationMinutes !== undefined ? { durationMinutes } : {})
      };
      let decision = { conflicts: [] };
      if (scheduledAt !== undefined || durationMinutes !== undefined) {
        const existingTask = await repository.findActiveById(id);
        if (!existingTask) {
          return { status: "not_found", message: "No active task was found with that ID." };
        }
        decision = await checkSchedule(
          repository,
          confirmScheduleConflict,
          { ...existingTask, ...data },
          id
        );
        if (!decision.allowed) return decision.result;
      }

      const task = await repository.update(id, data);

      return task
        ? {
          status: "updated",
          task: taskSummary(task),
          ...scheduleConflictInfo(decision)
        }
        : { status: "not_found", message: "No active task was found with that ID." };
    },

    async delete(input) {
      const parsed = parse(deleteTaskSchema, input);
      if (parsed.error) return parsed.error;

      const task = await repository.findActiveById(parsed.data.task_id);
      if (!task) {
        return { status: "not_found", message: "No active task was found with that ID." };
      }

      const deletedAt = new Date();
      const deleted = await repository.softDelete(task.id, deletedAt);
      if (!deleted) {
        return { status: "not_found", message: "The task is no longer active and was not deleted." };
      }

      return {
        status: "deleted",
        task: taskSummary(task)
      };
    }
  };
}
