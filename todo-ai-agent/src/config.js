import "dotenv/config";
import { z } from "zod";

const configSchema = z.object({
  DATABASE_URL: z.url(),
  LLM_API_KEY: z.string().min(1).refine(
    (key) => !key.startsWith("replace-with-"),
    "Replace the example API key with a real provider key"
  ),
  LLM_BASE_URL: z.url().default("https://api.groq.com/openai/v1"),
  LLM_MODEL: z.string().min(1).default("openai/gpt-oss-20b")
});

export function loadConfig(env = process.env) {
  return configSchema.parse({
    DATABASE_URL: env.DATABASE_URL,
    LLM_API_KEY: env.LLM_API_KEY,
    LLM_BASE_URL: env.LLM_BASE_URL ?? "https://api.groq.com/openai/v1",
    LLM_MODEL: env.LLM_MODEL ?? "openai/gpt-oss-20b"
  });
}
