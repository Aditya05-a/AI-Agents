import { describe, expect, it, vi } from "vitest";
import { createTaskService } from "../src/services/tasks.js";

describe("task service", () => {
  it("rejects invalid task input without writing to the repository", async () => {
    const repository = { create: vi.fn() };
    const service = createTaskService(repository);

    const result = await service.create({ title: " " });

    expect(result.status).toBe("invalid_input");
    expect(repository.create).not.toHaveBeenCalled();
  });

  it("maps search filters and enforces the validated result limit", async () => {
    const repository = { search: vi.fn().mockResolvedValue([]) };
    const service = createTaskService(repository);

    const result = await service.search({
      query: "travel",
      status: "open",
      due_before: "2027-03-01T00:00:00Z"
    });

    expect(result).toEqual({ status: "ok", tasks: [], has_more: false });
    expect(repository.search).toHaveBeenCalledWith({
      query: "travel",
      status: "open",
      dueBefore: new Date("2027-03-01T00:00:00Z"),
      limit: 20
    });
    expect((await service.search({ limit: 101 })).status).toBe("invalid_input");
  });

  it("reports when more tasks exist than the requested limit", async () => {
    const repository = {
      search: vi.fn().mockResolvedValue([
        { id: "task-1", title: "First", description: null, status: "open", dueAt: null },
        { id: "task-2", title: "Second", description: null, status: "open", dueAt: null }
      ])
    };
    const service = createTaskService(repository);

    const result = await service.search({ limit: 1 });

    expect(result).toEqual({
      status: "ok",
      tasks: [{
        id: "task-1",
        title: "First",
        description: null,
        status: "open",
        dueAt: null,
        scheduledAt: undefined,
        durationMinutes: undefined
      }],
      has_more: true
    });
    expect(repository.search).toHaveBeenCalledWith({
      query: undefined,
      status: undefined,
      dueBefore: undefined,
      limit: 1
    });
  });

  it("returns only task summary fields to the agent", async () => {
    const repository = {
      create: vi.fn().mockResolvedValue({
        id: "task-1",
        title: "Buy milk",
        description: null,
        status: "open",
        dueAt: null,
        scheduledAt: null,
        durationMinutes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null
      })
    };
    const service = createTaskService(repository);

    const result = await service.create({ title: "Buy milk" });

    expect(Object.keys(result.task)).toEqual([
      "id",
      "title",
      "description",
      "status",
      "dueAt",
      "scheduledAt",
      "durationMinutes"
    ]);
  });

  it("does not save an overlapping schedule until the user approves it", async () => {
    const conflict = {
      id: "73156db9-8f04-4e77-9c0a-86d09f03b288",
      title: "Existing appointment",
      description: null,
      status: "open",
      dueAt: null,
      scheduledAt: new Date("2027-03-01T10:30:00Z"),
      durationMinutes: 30
    };
    const repository = {
      findScheduleConflicts: vi.fn().mockResolvedValue([conflict]),
      create: vi.fn()
    };
    const confirmScheduleConflict = vi.fn().mockResolvedValue(false);
    const service = createTaskService(repository, { confirmScheduleConflict });

    const result = await service.create({
      title: "New appointment",
      scheduled_at: "2027-03-01T10:00:00Z",
      duration_minutes: 60
    });

    expect(result.status).toBe("cancelled");
    expect(confirmScheduleConflict).toHaveBeenCalledWith(expect.objectContaining({
      proposed: expect.objectContaining({ title: "New appointment" }),
      conflicts: [expect.objectContaining({ title: "Existing appointment" })],
      hasMore: false
    }));
    expect(repository.create).not.toHaveBeenCalled();
  });

  it("saves an overlapping schedule only after approval", async () => {
    const repository = {
      findScheduleConflicts: vi.fn().mockResolvedValue([
        {
          id: "73156db9-8f04-4e77-9c0a-86d09f03b288",
          title: "Existing appointment",
          scheduledAt: new Date("2027-03-01T10:30:00Z"),
          durationMinutes: 30
        }
      ]),
      create: vi.fn().mockImplementation(async (data) => ({ id: "new-task", ...data }))
    };
    const service = createTaskService(repository, {
      confirmScheduleConflict: vi.fn().mockResolvedValue(true)
    });

    const result = await service.create({
      title: "New appointment",
      scheduled_at: "2027-03-01T10:00:00Z",
      duration_minutes: 60
    });

    expect(result.status).toBe("created");
    expect(result.schedule_conflicts).toHaveLength(1);
    expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({
      scheduledAt: new Date("2027-03-01T10:00:00Z"),
      durationMinutes: 60
    }));
  });

  it("checks overlaps on schedule updates and excludes the task being updated", async () => {
    const taskId = "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18";
    const existing = {
      id: taskId,
      title: "Appointment",
      status: "open",
      scheduledAt: new Date("2027-03-01T09:00:00Z"),
      durationMinutes: 30
    };
    const repository = {
      findActiveById: vi.fn().mockResolvedValue(existing),
      findScheduleConflicts: vi.fn().mockResolvedValue([{
        id: "73156db9-8f04-4e77-9c0a-86d09f03b288",
        title: "Other appointment",
        scheduledAt: new Date("2027-03-01T10:30:00Z"),
        durationMinutes: 30
      }]),
      update: vi.fn()
    };
    const service = createTaskService(repository, {
      confirmScheduleConflict: vi.fn().mockResolvedValue(false)
    });

    const result = await service.update({
      task_id: taskId,
      scheduled_at: "2027-03-01T10:00:00Z",
      duration_minutes: 60
    });

    expect(result.status).toBe("cancelled");
    expect(repository.findScheduleConflicts).toHaveBeenCalledWith(
      new Date("2027-03-01T10:00:00Z"),
      60,
      taskId
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it("soft-deletes immediately when called for an active task", async () => {
    const task = { id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18", title: "Old task" };
    const repository = {
      findActiveById: vi.fn().mockResolvedValue(task),
      softDelete: vi.fn().mockResolvedValue(true)
    };
    const service = createTaskService(repository);

    const result = await service.delete({ task_id: task.id });

    expect(result.status).toBe("deleted");
    expect(repository.softDelete).toHaveBeenCalledWith(task.id, expect.any(Date));
  });

  it("returns not found for missing active tasks", async () => {
    const repository = { findActiveById: vi.fn().mockResolvedValue(null) };
    const service = createTaskService(repository);

    const result = await service.delete(
      { task_id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18" }
    );

    expect(result.status).toBe("not_found");
  });
});
