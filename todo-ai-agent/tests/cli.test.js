import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { formatScheduleConflictMessage, runInteractiveCli } from "../src/cli.js";

class FakeReadline extends EventEmitter {
  constructor(inputs) {
    super();
    this.inputs = inputs;
    this.closed = false;
  }

  async question() {
    return this.inputs.shift();
  }

  close() {
    this.closed = true;
    this.emit("close");
  }
}

describe("interactive CLI", () => {
  it("warns about overlapping tasks in natural language without exposing IDs", () => {
    const message = formatScheduleConflictMessage({
      proposed: {
        id: "internal-new-id",
        title: "Meet Alex",
        scheduledAt: new Date("2027-03-01T10:00:00Z"),
        durationMinutes: 60
      },
      conflicts: [{
        id: "internal-existing-id",
        title: "Dentist appointment",
        scheduledAt: new Date("2027-03-01T10:30:00Z"),
        durationMinutes: 30
      }],
      hasMore: false
    });

    expect(message).toContain('"Meet Alex"');
    expect(message).toContain('"Dentist appointment"');
    expect(message).toContain("overlaps with");
    expect(message).toContain("Save the new task anyway?");
    expect(message).not.toContain("internal-new-id");
    expect(message).not.toContain("internal-existing-id");
  });

  it("handles help, prompts the agent, and closes on exit", async () => {
    const rl = new FakeReadline(["/help", "Show my tasks", "/exit"]);
    const write = vi.fn();
    const agent = { respond: vi.fn().mockResolvedValue("Here are your tasks.") };

    await runInteractiveCli({ agent, rl, output: { write } });

    expect(write).toHaveBeenCalledWith(expect.stringContaining("/help"));
    expect(agent.respond).toHaveBeenCalledWith("Show my tasks");
    expect(write).toHaveBeenCalledWith("Here are your tasks.\n");
    expect(rl.closed).toBe(true);
  });

  it("shows a clear provider error when API credit is exhausted", async () => {
    const rl = new FakeReadline(["Create a task", "/exit"]);
    const write = vi.fn();
    const agent = {
      respond: vi.fn().mockRejectedValue({
        code: "credit_balance_exhausted",
        status: 429
      })
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      await runInteractiveCli({ agent, rl, output: { write } });
      expect(write).toHaveBeenCalledWith(expect.stringContaining("exhausted API credit"));
    } finally {
      log.mockRestore();
    }
  });

  it("explains provider tool-call failures", async () => {
    const rl = new FakeReadline(["Remind me to buy milk", "/exit"]);
    const write = vi.fn();
    const agent = {
      respond: vi.fn().mockRejectedValue({ code: "tool_use_failed", status: 400 })
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      await runInteractiveCli({ agent, rl, output: { write } });
      expect(write).toHaveBeenCalledWith(expect.stringContaining("Clarify missing dates"));
    } finally {
      log.mockRestore();
    }
  });
});
