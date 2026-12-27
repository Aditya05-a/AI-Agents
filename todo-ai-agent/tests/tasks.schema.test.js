import { describe, expect, it } from "vitest";
import {
  createTaskSchema,
  searchTasksSchema,
  updateTaskSchema
} from "../src/schemas/tasks.js";

describe("task schemas", () => {
  it("rejects an empty title", () => {
    expect(createTaskSchema.safeParse({ title: "   " }).success).toBe(false);
  });

  it("requires at least one update field", () => {
    expect(updateTaskSchema.safeParse({
      task_id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18"
    }).success).toBe(false);
  });

  it("accepts valid task input", () => {
    expect(createTaskSchema.parse({
      title: "Renew passport",
      due_at: "2027-01-27T00:00:00Z"
    })).toEqual({
      title: "Renew passport",
      due_at: "2027-01-27T00:00:00Z"
    });
  });

  it("requires a scheduled start and positive duration together", () => {
    expect(createTaskSchema.safeParse({
      title: "Meet with Alex",
      scheduled_at: "2027-03-01T10:00:00Z"
    }).success).toBe(false);
    expect(createTaskSchema.safeParse({
      title: "Meet with Alex",
      scheduled_at: "2027-03-01T10:00:00Z",
      duration_minutes: 0
    }).success).toBe(false);
    expect(createTaskSchema.parse({
      title: "Meet with Alex",
      scheduled_at: "2027-03-01T10:00:00Z",
      duration_minutes: 60
    })).toMatchObject({
      scheduled_at: "2027-03-01T10:00:00Z",
      duration_minutes: 60
    });
  });

  it("requires both schedule fields to be set or cleared during updates", () => {
    expect(updateTaskSchema.safeParse({
      task_id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18",
      scheduled_at: null
    }).success).toBe(false);
    expect(updateTaskSchema.safeParse({
      task_id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18",
      scheduled_at: null,
      duration_minutes: null
    }).success).toBe(true);
  });

  it("accepts null optional tool arguments without treating them as dates or filters", () => {
    expect(createTaskSchema.parse({
      title: "Buy milk",
      description: null,
      due_at: null
    })).toEqual({
      title: "Buy milk",
      description: null,
      due_at: null
    });
    expect(searchTasksSchema.parse({
      query: null,
      status: null,
      due_before: null,
      limit: null
    })).toEqual({
      query: null,
      status: null,
      due_before: null,
      limit: 20
    });
  });
});
