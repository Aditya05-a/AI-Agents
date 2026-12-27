ALTER TABLE "tasks"
ADD COLUMN "scheduled_at" TIMESTAMPTZ(3),
ADD COLUMN "duration_minutes" INTEGER;

CREATE INDEX "tasks_scheduled_at_idx" ON "tasks"("scheduled_at");
