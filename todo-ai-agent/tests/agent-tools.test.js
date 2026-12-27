import { describe, expect, it, vi } from "vitest";
import { TodoAgent } from "../src/services/agent.js";

describe("agent tool routing", () => {
  it("validates and dispatches a tool call, then returns the model response", async () => {
    const task = { id: "task-1", title: "Renew passport" };
    const taskService = {
      create: vi.fn().mockResolvedValue({ status: "created", task })
    };
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({
          text: "",
          outputItems: [{
            type: "function_call",
            call_id: "call-1",
            name: "create_task",
            arguments: JSON.stringify({ title: "Renew passport" })
          }],
          toolCalls: [{
            callId: "call-1",
            name: "create_task",
            arguments: JSON.stringify({ title: "Renew passport" })
          }]
        })
        .mockResolvedValueOnce({
          text: "Task created.",
          outputItems: [],
          toolCalls: []
        })
    };
    const agent = new TodoAgent(provider, taskService);

    await expect(agent.respond("Add a passport task")).resolves.toBe("Task created.");
    expect(taskService.create).toHaveBeenCalledWith({ title: "Renew passport" });
    expect(provider.complete.mock.calls[1][0]).toContainEqual({
      type: "function_call_output",
      call_id: "call-1",
      output: JSON.stringify({ status: "created", task })
    });
    expect(provider.complete.mock.calls[0][1].map((tool) => tool.name)).toEqual([
      "create_task",
      "search_tasks",
      "update_task",
      "delete_task"
    ]);
  });

  it("returns an input error instead of dispatching malformed tool arguments", async () => {
    const taskService = { create: vi.fn() };
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({
          text: "",
          toolCalls: [{
            callId: "call-bad",
            name: "create_task",
            arguments: "{"
          }]
        })
        .mockResolvedValueOnce({
          text: "I could not create that task.",
          toolCalls: []
        })
    };
    const agent = new TodoAgent(provider, taskService);

    await expect(agent.respond("Add a task")).resolves.toBe("I could not create that task.");
    expect(taskService.create).not.toHaveBeenCalled();
    expect(provider.complete.mock.calls[1][0]).toContainEqual(expect.objectContaining({
      type: "function_call_output",
      output: expect.stringContaining("valid JSON")
    }));
  });

  it("does not execute unknown tools", async () => {
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({
          toolCalls: [{ callId: "call-unknown", name: "run_sql", arguments: "{}" }]
        })
        .mockResolvedValueOnce({ text: "I can't do that.", toolCalls: [] })
    };
    const agent = new TodoAgent(provider, {});

    await expect(agent.respond("Run SQL")).resolves.toBe("I can't do that.");
    expect(provider.complete.mock.calls[1][0]).toContainEqual(expect.objectContaining({
      type: "function_call_output",
      output: expect.stringContaining('"status":"invalid_input"')
    }));
  });

  it("blocks an update when search results are ambiguous", async () => {
    const taskService = {
      search: vi.fn().mockResolvedValue({
        status: "ok",
        tasks: [
          { id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18", title: "Grocery list" },
          { id: "73156db9-8f04-4e77-9c0a-86d09f03b288", title: "Grocery list" }
        ],
        has_more: false
      }),
      update: vi.fn()
    };
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({
          toolCalls: [
            { callId: "search", name: "search_tasks", arguments: '{"query":"grocery"}' },
            {
              callId: "update",
              name: "update_task",
              arguments: JSON.stringify({
                task_id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18",
                status: "done"
              })
            }
          ]
        })
        .mockResolvedValueOnce({ text: "Which grocery task do you mean?", toolCalls: [] })
    };
    const agent = new TodoAgent(provider, taskService);

    await agent.respond("Mark the grocery task done");

    expect(taskService.update).not.toHaveBeenCalled();
    expect(provider.complete.mock.calls[1][0]).toContainEqual(expect.objectContaining({
      type: "function_call_output",
      output: expect.stringContaining('"status":"ambiguous"')
    }));
  });

  it("updates a task when the current search has one unique result", async () => {
    const task = { id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18", title: "Passport" };
    const taskService = {
      search: vi.fn().mockResolvedValue({ status: "ok", tasks: [task], has_more: false }),
      update: vi.fn().mockResolvedValue({ status: "updated", task: { ...task, status: "done" } })
    };
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({
          toolCalls: [
            { callId: "search", name: "search_tasks", arguments: '{"query":"passport"}' },
            {
              callId: "update",
              name: "update_task",
              arguments: JSON.stringify({ task_id: task.id, status: "done" })
            }
          ]
        })
        .mockResolvedValueOnce({ text: "Passport task marked done.", toolCalls: [] })
    };
    const agent = new TodoAgent(provider, taskService);

    await expect(agent.respond("Mark the passport task done")).resolves.toBe(
      "Passport task marked done."
    );

    expect(taskService.update).toHaveBeenCalledWith({ task_id: task.id, status: "done" });
  });

  it("requires a search before updating a task described in natural language", async () => {
    const taskService = { update: vi.fn() };
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({
          toolCalls: [{
            callId: "update",
            name: "update_task",
            arguments: JSON.stringify({
              task_id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18",
              status: "done"
            })
          }]
        })
        .mockResolvedValueOnce({ text: "I need to search for that task first.", toolCalls: [] })
    };
    const agent = new TodoAgent(provider, taskService);

    await agent.respond("Mark the travel task done");

    expect(taskService.update).not.toHaveBeenCalled();
    expect(provider.complete.mock.calls[1][0]).toContainEqual(expect.objectContaining({
      type: "function_call_output",
      output: expect.stringContaining('"status":"selection_required"')
    }));
  });

  it("rejects a tool batch that exceeds the per-request limit", async () => {
    const taskService = { create: vi.fn() };
    const provider = {
      complete: vi.fn().mockResolvedValue({
        toolCalls: Array.from({ length: 6 }, (_, index) => ({
          callId: `call-${index}`,
          name: "create_task",
          arguments: JSON.stringify({ title: `Task ${index}` })
        }))
      })
    };
    const agent = new TodoAgent(provider, taskService);

    await expect(agent.respond("Create a few tasks")).resolves.toContain("too many tool steps");
    expect(taskService.create).not.toHaveBeenCalled();
  });

  it("deletes immediately when the user supplies the exact task ID", async () => {
    const taskId = "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18";
    const taskService = {
      delete: vi.fn().mockResolvedValue({ status: "deleted", task: { title: "Old task" } })
    };
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({
          toolCalls: [{
            callId: "delete",
            name: "delete_task",
            arguments: JSON.stringify({ task_id: taskId })
          }]
        })
        .mockResolvedValueOnce({ text: "Deleted the task.", toolCalls: [] })
    };
    const agent = new TodoAgent(provider, taskService);

    await expect(agent.respond(`Delete task ${taskId}`)).resolves.toBe("Deleted the task.");
    expect(taskService.delete).toHaveBeenCalledWith({ task_id: taskId });
  });

  it("blocks deletion when task search results are ambiguous", async () => {
    const taskService = {
      search: vi.fn().mockResolvedValue({
        status: "ok",
        tasks: [
          { id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18", title: "Grocery list" },
          { id: "73156db9-8f04-4e77-9c0a-86d09f03b288", title: "Grocery list" }
        ],
        has_more: false
      }),
      delete: vi.fn()
    };
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({
          toolCalls: [
            { callId: "search", name: "search_tasks", arguments: '{"query":"grocery"}' },
            {
              callId: "delete",
              name: "delete_task",
              arguments: JSON.stringify({ task_id: "edb3bb35-7a4d-4d5d-b4c1-6d6f85c40c18" })
            }
          ]
        })
        .mockResolvedValueOnce({ text: "Which grocery task should I delete?", toolCalls: [] })
    };
    const agent = new TodoAgent(provider, taskService);

    await agent.respond("Delete the grocery task");

    expect(taskService.delete).not.toHaveBeenCalled();
    expect(provider.complete.mock.calls[1][0]).toContainEqual(expect.objectContaining({
      type: "function_call_output",
      output: expect.stringContaining('"status":"ambiguous"')
    }));
  });
});
