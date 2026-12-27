import { deleteTaskSchema, updateTaskSchema } from "../schemas/tasks.js";

const systemInstruction = [
  "You manage TODO tasks using only the supplied application tools.",
  "Answer the user in concise natural language. Never display raw database rows, tables, JSON, or internal task IDs.",
  "Include only task details relevant to the user's request; do not list every stored field by default.",
  "When describing multiple tasks, use short natural-language sentences or bullets, never a table.",
  "For a reminder request without a clear date and time, ask when the user wants the reminder; never invent a due date.",
  "For ordinary tasks without a due date, omit due_at. Never send null for optional tool arguments unless null means explicitly clearing a field.",
  "For a scheduled task, require both a clear start date/time and duration; ask for either missing value instead of guessing.",
  "If a scheduled task overlaps an existing task, the application warns the user and asks whether to save it. Do not report it saved unless the tool confirms.",
  "Use search_tasks to identify tasks by a user's description before updating or deleting them.",
  "If a search returns multiple plausible tasks, show the candidates and ask the user to choose; do not guess.",
  "When the user requests an update or deletion, execute it as soon as the task is uniquely identified. Deletions are soft-deletes.",
  "Never claim any operation succeeded unless its tool result confirms success.",
  "Dates must be ISO 8601 timestamps in UTC. Task status is open, in_progress, or done."
].join(" ");

const tools = [
  {
    type: "function",
    name: "create_task",
    description: "Create a TODO task.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short task title, at most 200 characters." },
        description: { type: ["string", "null"], description: "Optional task details." },
        due_at: { type: ["string", "null"], description: "Optional task deadline in ISO 8601 UTC." },
        scheduled_at: { type: ["string", "null"], description: "Optional event start in ISO 8601 UTC, distinct from a task deadline; provide with duration_minutes." },
        duration_minutes: { type: ["integer", "null"], minimum: 1, maximum: 10080, description: "Scheduled task duration in minutes; provide with scheduled_at." }
      },
      required: ["title"],
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "search_tasks",
    description: "Search active tasks by text and optional status or due date.",
    parameters: {
      type: "object",
      properties: {
        query: { type: ["string", "null"], description: "Text to match in a task title or description." },
        status: { type: ["string", "null"], enum: ["open", "in_progress", "done", null] },
        due_before: { type: ["string", "null"], description: "Return tasks due by this ISO 8601 UTC date and time." },
        limit: { type: ["integer", "null"], minimum: 1, maximum: 100 }
      },
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "update_task",
    description: "Update one task by its UUID. Search first when the user identifies the task by description. Use null to clear its description or due date; provide scheduled_at and duration_minutes together to set or clear a schedule.",
    parameters: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "UUID of the task to update." },
        title: { type: ["string", "null"], description: "Replacement task title." },
        description: { type: ["string", "null"], description: "Replacement details, or null to clear." },
        status: { type: ["string", "null"], enum: ["open", "in_progress", "done", null] },
        due_at: { type: ["string", "null"], description: "Replacement task deadline in ISO 8601 UTC, or null to clear." },
        scheduled_at: { type: ["string", "null"], description: "Event start in ISO 8601 UTC, or null to clear with duration_minutes." },
        duration_minutes: { type: ["integer", "null"], minimum: 1, maximum: 10080, description: "Scheduled task duration in minutes, or null to clear with scheduled_at." }
      },
      required: ["task_id"],
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "delete_task",
    description: "Immediately soft-delete one task by its UUID after it has been uniquely identified. Search first when the user identifies the task by description.",
    parameters: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "UUID of the task to delete." }
      },
      required: ["task_id"],
      additionalProperties: false
    }
  }
];

export class TodoAgent {
  constructor(provider, taskService, { maxToolRounds = 5 } = {}) {
    this.provider = provider;
    this.taskService = taskService;
    this.maxToolRounds = maxToolRounds;
    this.messages = [{ role: "system", content: systemInstruction }];
  }

  async respond(prompt) {
    const messages = [...this.messages, { role: "user", content: prompt }];
    const selectionContext = {
      explicitIds: new Set(prompt.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? []),
      lastSearch: null
    };
    let toolRounds = 0;
    let toolCallCount = 0;

    while (true) {
      const result = await this.provider.complete(messages, tools);
      const toolCalls = result.toolCalls ?? [];

      if (toolCalls.length === 0) {
        const responseText = result.text?.trim()
          ? result.text
          : "I could not produce a response. Please rephrase your request and try again.";
        if (result.outputItems?.length) {
          messages.push(...result.outputItems);
        } else {
          messages.push({ role: "assistant", content: responseText });
        }
        this.messages = messages;
        return responseText;
      }

      if (toolRounds >= this.maxToolRounds || toolCallCount + toolCalls.length > this.maxToolRounds) {
        return "I stopped before taking another action because this request required too many tool steps. Please review your tasks and try a more specific request.";
      }

      if (result.outputItems?.length) {
        messages.push(...result.outputItems);
      } else {
        messages.push(...toolCalls.map((call) => ({
          type: "function_call",
          call_id: call.callId,
          name: call.name,
          arguments: call.arguments
        })));
      }

      for (const call of toolCalls) {
        const output = await this.executeTool(call, selectionContext);
        messages.push({
          type: "function_call_output",
          call_id: call.callId,
          output: JSON.stringify(output)
        });
      }
      toolRounds += 1;
      toolCallCount += toolCalls.length;
    }
  }

  async executeTool(call, selectionContext) {
    let args;
    try {
      args = JSON.parse(call.arguments);
    } catch {
      return { status: "invalid_input", message: "Tool arguments were not valid JSON." };
    }

    try {
      switch (call.name) {
        case "create_task":
          return await this.taskService.create(args);
        case "search_tasks": {
          const result = await this.taskService.search(args);
          if (result.status === "ok") selectionContext.lastSearch = result;
          return result;
        }
        case "update_task": {
          const selectionError = this.checkTaskSelection(
            args,
            updateTaskSchema,
            selectionContext
          );
          if (selectionError) return selectionError;
          return await this.taskService.update(args);
        }
        case "delete_task": {
          const selectionError = this.checkTaskSelection(
            args,
            deleteTaskSchema,
            selectionContext
          );
          if (selectionError) return selectionError;
          return await this.taskService.delete(args);
        }
        default:
          return { status: "invalid_input", message: "That task operation is not supported." };
      }
    } catch (error) {
      console.error("Task tool execution failed.", {
        tool: call.name,
        code: error.code ?? "unknown"
      });
      return { status: "error", message: "The task operation failed. No success is being reported." };
    }
  }

  checkTaskSelection(args, schema, { explicitIds, lastSearch }) {
    const parsed = schema.safeParse(args);
    if (!parsed.success) return null;

    const taskId = parsed.data.task_id.toLowerCase();
    if (explicitIds.has(taskId)) return null;
    if (!lastSearch) {
      return {
        status: "selection_required",
        message: "Search for the task in this turn before updating or deleting it."
      };
    }
    if (lastSearch.tasks.length === 0 && !lastSearch.has_more) {
      return { status: "not_found", message: "No active tasks matched that search." };
    }
    if (lastSearch.has_more || lastSearch.tasks.length !== 1) {
      return {
        status: "ambiguous",
        message: "More than one task matched. Ask the user to choose, then search again for a unique match.",
        tasks: lastSearch.tasks.map(({ id, title, description, dueAt, status }) => ({
          id,
          title,
          description,
          dueAt,
          status
        }))
      };
    }
    if (lastSearch.tasks[0].id.toLowerCase() !== taskId) {
      return {
        status: "selection_required",
        message: "The requested task was not the unique result of the latest search. Search again to identify it."
      };
    }
    return null;
  }
}
