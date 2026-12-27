import { describe, expect, it, vi } from "vitest";
import { createTaskRepository } from "../src/repositories/tasks.js";

describe("task repository", () => {
  it("excludes soft-deleted rows and applies the requested search filters", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const repository = createTaskRepository({ task: { findMany } });

    await repository.search({
      query: "travel",
      status: "open",
      dueBefore: new Date("2027-03-01T00:00:00Z"),
      limit: 5
    });

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        deletedAt: null,
        status: "open",
        dueAt: { lte: new Date("2027-03-01T00:00:00Z") },
        OR: [
          { title: { contains: "travel", mode: "insensitive" } },
          { description: { contains: "travel", mode: "insensitive" } }
        ]
      },
      take: 6,
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
        dueAt: true,
        scheduledAt: true,
        durationMinutes: true
      }
    }));
  });

  it("queries only active intervals that can overlap and parameterizes time values", async () => {
    const $queryRaw = vi.fn().mockResolvedValue([]);
    const repository = createTaskRepository({ $queryRaw });
    const start = new Date("2027-03-01T10:00:00Z");
    const excludeTaskId = "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18";

    await repository.findScheduleConflicts(start, 60, excludeTaskId);

    const [query, scheduledEnd, scheduledStart, excludedId, excludedIdAgain] =
      $queryRaw.mock.calls[0];
    expect(query.join("")).toContain('"status" <> \'done\'');
    expect(query.join("")).toContain('"scheduled_at" + ("duration_minutes" * INTERVAL');
    expect([scheduledEnd, scheduledStart, excludedId, excludedIdAgain]).toEqual([
      new Date("2027-03-01T11:00:00Z"),
      start,
      excludeTaskId,
      excludeTaskId
    ]);
  });

  it("updates only active tasks", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const repository = createTaskRepository({ task: { updateMany } });

    await expect(repository.update("task-id", { status: "done" })).resolves.toBeNull();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "task-id", deletedAt: null },
      data: { status: "done" }
    });
  });
});
