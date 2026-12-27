import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.js";
import { createPrismaClient } from "./db.js";
import { createOpenAICompatibleProvider } from "./llm/provider.js";
import { createTaskRepository } from "./repositories/tasks.js";
import { TodoAgent } from "./services/agent.js";
import { createTaskService } from "./services/tasks.js";

function requestErrorMessage(error) {
  if (error.code === "tool_use_failed") {
    return "The model returned a tool request the provider could not process. Clarify missing dates or rephrase the request.";
  }
  if (error.code === "credit_balance_exhausted") {
    return "The configured LLM provider reports exhausted API credit. Check the account and project for this API key.";
  }
  if (error.status === 401) return "The LLM provider rejected the API key. Check LLM_API_KEY in .env.";
  if (error.status === 403) return "The LLM provider denied access to the configured model. Check LLM_MODEL access.";
  if (error.status === 429) return "The LLM provider rate-limited the request. Please wait and try again.";
  return "The agent request failed. Please check the configuration and try again.";
}

function displayTaskTitle(title) {
  return title.replace(/[\u0000-\u001f\u007f]/g, " ");
}

function formatScheduledInterval(task) {
  const start = new Date(task.scheduledAt);
  const end = new Date(start.getTime() + task.durationMinutes * 60_000);
  const format = (date) => date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short"
  });
  return `${format(start)} to ${format(end)}`;
}

function naturalList(items) {
  if (items.length < 2) return items[0] ?? "another task";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

export function formatScheduleConflictMessage({ proposed, conflicts, hasMore }) {
  const proposedDescription = `"${displayTaskTitle(proposed.title)}" (${formatScheduledInterval(proposed)})`;
  const conflictDescriptions = conflicts.map((task) =>
    `"${displayTaskTitle(task.title)}" (${formatScheduledInterval(task)})`
  );
  if (hasMore) conflictDescriptions.push("other tasks");

  return `Schedule conflict: ${proposedDescription} overlaps with ${naturalList(conflictDescriptions)}. Save the new task anyway? Type yes to proceed: `;
}

export async function runInteractiveCli({ agent, rl, output }) {
  let closed = false;
  rl.on("close", () => {
    closed = true;
  });
  rl.on("SIGINT", () => rl.close());

  output.write("TODO Agent ready. Type /help or /exit.\n");

  while (!closed) {
    let prompt;
    try {
      prompt = await rl.question("> ");
    } catch (error) {
      if (closed || error.code === "ERR_USE_AFTER_CLOSE") break;
      throw error;
    }

    const trimmed = prompt.trim();
    if (!trimmed) continue;
    if (trimmed === "/exit") break;
    if (trimmed === "/help") {
      output.write("Commands:\n  /help  Show this help\n  /exit  Exit the agent\n");
      continue;
    }

    try {
      const response = await agent.respond(trimmed);
      output.write(`${response}\n`);
    } catch (error) {
      console.error("Agent request failed.", {
        status: error.status ?? "unknown",
        code: error.code ?? "unknown"
      });
      output.write(`${requestErrorMessage(error)}\n`);
    }
  }

  if (!closed) rl.close();
}

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch {
    output.write("Configuration error: required environment variables are missing or invalid.\n");
    output.write("Copy .env.example to .env and set DATABASE_URL and LLM_API_KEY.\n");
    process.exitCode = 1;
    return;
  }

  const database = createPrismaClient(config.DATABASE_URL);
  const rl = readline.createInterface({ input, output });
  const repository = createTaskRepository(database.prisma);
  const confirmScheduleConflict = async ({ proposed, conflicts, hasMore }) => {
    if (rl.closed) return false;
    const answer = await rl.question(formatScheduleConflictMessage({
      proposed,
      conflicts,
      hasMore
    }));
    return /^yes$/i.test(answer.trim());
  };
  const taskService = createTaskService(repository, { confirmScheduleConflict });
  const agent = new TodoAgent(
    createOpenAICompatibleProvider(config.LLM_API_KEY, config.LLM_MODEL, config.LLM_BASE_URL),
    taskService
  );

  try {
    await database.prisma.$connect();
    await runInteractiveCli({ agent, rl, output });
  } catch (error) {
    console.error("Unable to start the TODO agent.", {
      code: error.code ?? "unknown"
    });
    output.write("Could not connect to PostgreSQL or start the terminal interface. Check DATABASE_URL and try again.\n");
    process.exitCode = 1;
  } finally {
    rl.close();
    await database.disconnect();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error("Unexpected terminal startup failure.", {
      code: error.code ?? "unknown"
    });
    process.exitCode = 1;
  });
}
