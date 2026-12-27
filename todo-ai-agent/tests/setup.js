import { afterEach } from "vitest";

afterEach(() => {
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_MODEL;
  delete process.env.DATABASE_URL;
});
