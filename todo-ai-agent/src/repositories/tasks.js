const taskSummarySelect = {
  id: true,
  title: true,
  description: true,
  status: true,
  dueAt: true,
  scheduledAt: true,
  durationMinutes: true
};

export function createTaskRepository(prisma) {
  const findActiveById = (id) => prisma.task.findFirst({
    where: { id, deletedAt: null },
    select: taskSummarySelect
  });

  return {
    create(data) {
      return prisma.task.create({ data, select: taskSummarySelect });
    },

    search({ query, status, dueBefore, limit }) {
      const where = {
        deletedAt: null,
        ...(status ? { status } : {}),
        ...(dueBefore ? { dueAt: { lte: dueBefore } } : {}),
        ...(query ? {
          OR: [
            { title: { contains: query, mode: "insensitive" } },
            { description: { contains: query, mode: "insensitive" } }
          ]
        } : {})
      };

      return prisma.task.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit + 1,
        select: taskSummarySelect
      });
    },

    findScheduleConflicts(scheduledAt, durationMinutes, excludeTaskId = null) {
      const scheduledEnd = new Date(
        scheduledAt.getTime() + durationMinutes * 60_000
      );

      return prisma.$queryRaw`
        SELECT
          "id",
          "title",
          "description",
          "status",
          "due_at" AS "dueAt",
          "scheduled_at" AS "scheduledAt",
          "duration_minutes" AS "durationMinutes"
        FROM "tasks"
        WHERE "deleted_at" IS NULL
          AND "status" <> 'done'
          AND "scheduled_at" < ${scheduledEnd}::timestamptz
          AND "scheduled_at" + ("duration_minutes" * INTERVAL '1 minute') > ${scheduledAt}::timestamptz
          AND (${excludeTaskId}::uuid IS NULL OR "id" <> ${excludeTaskId}::uuid)
        ORDER BY "scheduled_at" ASC
        LIMIT 6
      `;
    },

    findActiveById,

    async update(id, data) {
      const result = await prisma.task.updateMany({
        where: { id, deletedAt: null },
        data
      });

      if (result.count === 0) return null;
      return findActiveById(id);
    },

    async softDelete(id, deletedAt) {
      const result = await prisma.task.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt, updatedAt: deletedAt }
      });

      return result.count === 1;
    }
  };
}
