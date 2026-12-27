# TODO Agent

Interactive terminal TODO agent for Node.js. It uses OpenAI-compatible function
calling to create, search, update, and soft-delete tasks stored in PostgreSQL.
The agent summarizes results in natural language rather than displaying database
rows, tables, JSON, or internal task IDs.

## Prerequisites

- Node.js 26 LTS or a supported newer Node.js release
- PostgreSQL 18
- A Groq API key with access to the configured model and available API credit

## Setup

```powershell
Copy-Item .env.example .env
npm install
npm run prisma:generate
npm run prisma:migrate
npm start
```

Set `DATABASE_URL` and `LLM_API_KEY` in `.env`. The configured OpenAI-compatible
Groq endpoint is `https://api.groq.com/openai/v1`, and the default model is
`openai/gpt-oss-20b`. The database named in `DATABASE_URL` must already exist.

## Task operations

- Create tasks with a title and optional description or UTC due date. Scheduled
  tasks need both a UTC start time and a duration of 1 minute to 7 days.
- The agent checks whether scheduled task intervals overlap. It explains the
  conflicting tasks and asks before saving the overlapping schedule; if a
  duration is missing, it asks rather than assuming one.
- Search active tasks by title/description, status, and due date.
- Update a task by ID; search is used to identify tasks from natural-language
  descriptions, and ambiguous matches should be clarified rather than guessed.
- Update or delete a task as soon as it is uniquely identified. Deletion is
  soft, so deleted tasks are excluded from normal searches.
- Use `/help` for CLI commands and `/exit` to quit.

## Development

- `npm start` or `npm run chat` - start the terminal agent
- `npm test` - run unit tests
- `npm run lint` - run ESLint
- `npm run prisma:migrate` - create and apply development migrations
- `npm run prisma:deploy` - apply migrations in a deployed environment

Agent-tool tests use a mocked provider and do not call OpenAI.
