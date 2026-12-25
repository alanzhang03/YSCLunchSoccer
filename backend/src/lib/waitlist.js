export const MAX_ATTENDANCE = 50;

export const WAITLIST_STATUS = 'waitlist';

export function teamsAreRandomized(session) {
  return Boolean(session?.teamsLocked && session?.lockedTeams);
}

async function lockSessionRow(tx, sessionId) {
  await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${sessionId} FOR UPDATE`;
}

export async function resolveRsvpStatus(tx, session, requestedStatus, existing) {
  if (requestedStatus !== 'yes') return requestedStatus;

  const currentStatus = existing?.status;
  if (currentStatus === 'yes') return 'yes';
  if (currentStatus === WAITLIST_STATUS) return WAITLIST_STATUS;

  if (teamsAreRandomized(session)) return WAITLIST_STATUS;

  await lockSessionRow(tx, session.id);
  const fresh = await tx.session.findUnique({ where: { id: session.id } });
  if (teamsAreRandomized(fresh)) return WAITLIST_STATUS;

  const yesCount = await tx.attendance.count({
    where: { sessionId: session.id, status: 'yes', userId: { not: null } },
  });
  return yesCount >= MAX_ATTENDANCE ? WAITLIST_STATUS : 'yes';
}

export async function promoteFromWaitlist(tx, sessionId) {
  await lockSessionRow(tx, sessionId);
  const session = await tx.session.findUnique({ where: { id: sessionId } });
  if (!session || teamsAreRandomized(session)) return [];

  const yesCount = await tx.attendance.count({
    where: { sessionId, status: 'yes', userId: { not: null } },
  });
  const openSpots = MAX_ATTENDANCE - yesCount;
  if (openSpots <= 0) return [];

  const next = await tx.attendance.findMany({
    where: { sessionId, status: WAITLIST_STATUS, userId: { not: null } },
    orderBy: { updatedAt: 'asc' },
    take: openSpots,
    select: { id: true },
  });
  if (next.length === 0) return [];

  const ids = next.map((a) => a.id);
  await tx.attendance.updateMany({
    where: { id: { in: ids } },
    data: { status: 'yes' },
  });
  return ids;
}
