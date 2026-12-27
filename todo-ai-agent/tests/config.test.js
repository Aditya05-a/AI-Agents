import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("loads valid provider configuration and defaults to Groq", () => {
    const config = loadConfig({
      DATABASE_URL: "postgresql://postgres:secret@localhost:5432/todo_agent",
      LLM_API_KEY: "test-key"
    });

    expect(config.LLM_BASE_URL).toBe("https://api.groq.com/openai/v1");
    expect(config.LLM_MODEL).toBe("openai/gpt-oss-20b");
  });

  it("rejects missing configuration", () => {
    expect(() => loadConfig({})).toThrow();
  });

  it("rejects the example API key instead of sending it to a provider", () => {
    expect(() => loadConfig({
      DATABASE_URL: "postgresql://postgres:secret@localhost:5432/todo_agent",
      LLM_API_KEY: "replace-with-your-groq-api-key"
    })).toThrow();
  });
});
