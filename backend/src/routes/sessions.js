import { Router } from 'express';
import prisma from '../db/client.js';
import {
  authenticateUser,
  loadDbUser,
  requireAdmin,
} from '../middleware/auth.js';
import { getSession } from '../utils/getSession.js';
import redis from '../lib/redis.js';
import { strictLimiter } from '../middleware/rateLimiter.js';
import {
  WAITLIST_STATUS,
  promoteFromWaitlist,
  resolveRsvpStatus,
} from '../lib/waitlist.js';

const router = Router();

const publicUserSelect = {
  id: true,
  name: true,
  skill: true,
  position: true,
  ogGroup: true,
  wedGroup: true,
  avatarUrl: true,
};

async function invalidateSessionsCache() {
  await redis.del('sessions:all');
}

async function upsertRsvp(tx, session, userId, requestedStatus, userSelect) {
  let existing = await tx.attendance.findFirst({
    where: { sessionId: session.id, userId },
  });
  const ownsExisting = Boolean(existing);

  if (!existing) {
    existing = await tx.attendance.findFirst({
      where: { sessionId: session.id, userId: null },
    });
  }

  const status = await resolveRsvpStatus(
    tx,
    session,
    requestedStatus,
    ownsExisting ? existing : null,
  );
  const include = { user: { select: userSelect } };

  if (ownsExisting && existing.status === status) {
    const attendance = await tx.attendance.findUnique({
      where: { id: existing.id },
      include,
    });
    return { attendance };
  }

  const attendance = existing
    ? await tx.attendance.update({
        where: { id: existing.id },
        data: { status, userId },
        include,
      })
    : await tx.attendance.create({
        data: { sessionId: session.id, userId, status },
        include,
      });
  return { attendance };
}

router.get('/', async (req, res) => {
  try {
    const cacheKey = 'sessions:all';

    const cached = await redis.get(cacheKey);
    if (cached) {
      return res.json(JSON.parse(cached));
    }

    const sessions = await prisma.session.findMany({
      orderBy: { date: 'asc' },
      include: {
        attendances: {
          where: {
            userId: {
              not: null,
            },
          },
          include: {
            user: {
              select: publicUserSelect,
            },
          },
        },
      },
    });

    await redis.setex(cacheKey, 120, JSON.stringify(sessions));
    res.json(sessions);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post(
  '/:id/delete',
  authenticateUser,
  loadDbUser,
  requireAdmin,
  async (req, res) => {
    try {
      const sessionId = req.params.id;

      const session = await getSession(sessionId);
      if (!session) return res.status(404).json({ error: 'Session not found' });

      const deletedSession = await prisma.session.delete({
        where: {
          id: sessionId,
        },
      });
      await invalidateSessionsCache();
      res.status(200).json({ success: true, deletedSession });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

router.post(
  '/',
  authenticateUser,
  loadDbUser,
  requireAdmin,
  async (req, res) => {
    try {
      const {
        date,
        dayOfWeek,
        startTime,
        endTime,
        timezone = 'EST',
        group = '',
      } = req.body;

      if (!date || !dayOfWeek || !startTime || !endTime) {
        return res.status(400).json({
          error: 'Missing required fields: date, dayOfWeek, startTime, endTime',
        });
      }
      const [year, month, day] = date.split('-').map(Number);
      const sessionDate = new Date(year, month - 1, day, 0, 0, 0, 0);

      const session = await prisma.session.create({
        data: {
          date: sessionDate,
          dayOfWeek,
          startTime,
          endTime,
          timezone,
          group,
        },
        include: {
          attendances: {
            where: {
              userId: {
                not: null,
              },
            },
            include: {
              user: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  skill: true,
                  position: true,
                },
              },
            },
          },
        },
      });

      await invalidateSessionsCache();
      res.status(201).json(session);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

router.post(
  '/rsvp-multiple',
  strictLimiter,
  authenticateUser,
  loadDbUser,
  async (req, res) => {
    try {
      const dbUser = req.dbUser;
      const { sessionIds, status } = req.body;

      if (!Array.isArray(sessionIds) || sessionIds.length === 0) {
        return res
          .status(400)
          .json({ error: 'sessionIds must be a non-empty array' });
      }
      if (!['yes', 'no', 'maybe'].includes(status)) {
        return res
          .status(400)
          .json({ error: 'Status must be yes, no, or maybe' });
      }

      const sessions = await prisma.session.findMany({
        where: { id: { in: sessionIds } },
      });

      const attendances = await prisma.$transaction(async (tx) => {
        const results = [];

        for (const session of sessions) {
          const { attendance } = await upsertRsvp(
            tx,
            session,
            dbUser.id,
            status,
            {
              id: true,
              name: true,
              email: true,
              skill: true,
              position: true,
            },
          );
          await promoteFromWaitlist(tx, session.id);
          results.push(attendance);
        }

        return results;
      });

      await invalidateSessionsCache();
      res.json({ success: true, attendances });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

router.get(
  '/sessionsByUser',
  authenticateUser,
  loadDbUser,
  async (req, res) => {
    try {
      const dbUser = req.dbUser;
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const sessions = await prisma.session.findMany({
        where: {
          date: {
            gte: today,
          },
          attendances: {
            some: {
              userId: dbUser.id,
            },
          },
        },
        orderBy: { date: 'asc' },
        include: {
          attendances: {
            where: {
              userId: dbUser.id,
            },
            include: {
              user: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  skill: true,
                  position: true,
                },
              },
            },
          },
          _count: {
            select: {
              attendances: {
                where: { status: 'yes' },
              },
            },
          },
        },
      });
      res.json(sessions);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

router.post('/:id/attend', strictLimiter, authenticateUser, loadDbUser, async (req, res) => {
  try {
    const sessionId = req.params.id;
    const { status } = req.body;
    const dbUser = req.dbUser;

    if (!['yes', 'no', 'maybe'].includes(status)) {
      return res
        .status(400)
        .json({ error: 'Status must be yes, no, or maybe' });
    }

    const session = await getSession(sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    const attendance = await prisma.$transaction(async (tx) => {
      const { attendance } = await upsertRsvp(tx, session, dbUser.id, status, {
        id: true,
        name: true,
        email: true,
      });
      await promoteFromWaitlist(tx, sessionId);
      return attendance;
    });

    await invalidateSessionsCache();
    res.json({
      success: true,
      attendance,
      waitlisted: attendance.status === WAITLIST_STATUS,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/:id/attendances', async (req, res) => {
  try {
    const sessionId = req.params.id;

    const attendances = await prisma.attendance.findMany({
      where: { sessionId: sessionId },
      include: {
        user: {
          select: publicUserSelect,
        },
      },
    });

    const counts = {
      yes: attendances.filter((a) => a.status === 'yes').length,
      no: attendances.filter((a) => a.status === 'no').length,
      maybe: attendances.filter((a) => a.status === 'maybe').length,
      waitlist: attendances.filter((a) => a.status === WAITLIST_STATUS).length,
    };

    res.json({ attendances, counts });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const sessionId = req.params.id;
    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      include: {
        attendances: {
          where: {
            userId: {
              not: null,
            },
          },
          include: {
            user: {
              select: publicUserSelect,
            },
          },
        },
      },
    });

    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }

    res.json(session);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post(
  '/:id/attendances/delete',
  authenticateUser,
  loadDbUser,
  requireAdmin,
  async (req, res) => {
    try {
      const sessionId = req.params.id;
      const { attendanceIds } = req.body;

      if (!Array.isArray(attendanceIds) || attendanceIds.length === 0) {
        return res
          .status(400)
          .json({ error: 'attendanceIds must be a non-empty array' });
      }

      const session = await getSession(sessionId);
      if (!session) return res.status(404).json({ error: 'Session not found' });

      const attendances = await prisma.attendance.findMany({
        where: {
          id: { in: attendanceIds },
          sessionId: sessionId,
        },
      });

      if (attendances.length !== attendanceIds.length) {
        return res.status(400).json({
          error: 'Some attendances not found or do not belong to this session',
        });
      }

      const result = await prisma.$transaction(async (tx) => {
        const deleted = await tx.attendance.deleteMany({
          where: {
            id: { in: attendanceIds },
            sessionId: sessionId,
          },
        });
        await promoteFromWaitlist(tx, sessionId);
        return deleted;
      });

      await invalidateSessionsCache();
      res.json({
        success: true,
        deletedCount: result.count,
        deletedIds: attendanceIds,
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

router.post(
  '/:id/waitlist/:attendanceId/promote',
  authenticateUser,
  loadDbUser,
  requireAdmin,
  async (req, res) => {
    try {
      const { id: sessionId, attendanceId } = req.params;

      const attendance = await prisma.attendance.findFirst({
        where: { id: attendanceId, sessionId },
      });
      if (!attendance) {
        return res.status(404).json({ error: 'Attendance not found' });
      }
      if (attendance.status !== WAITLIST_STATUS) {
        return res
          .status(400)
          .json({ error: 'This player is not on the waitlist' });
      }

      const updated = await prisma.attendance.update({
        where: { id: attendanceId },
        data: { status: 'yes' },
        include: { user: { select: publicUserSelect } },
      });

      await invalidateSessionsCache();
      res.json({ success: true, attendance: updated });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

router.patch(
  '/:id/showTeams',
  authenticateUser,
  loadDbUser,
  requireAdmin,
  async (req, res) => {
    try {
      const sessionId = req.params.id;
      const { showTeams } = req.body;

      if (typeof showTeams !== 'boolean') {
        return res.status(400).json({ error: 'showTeams must be a boolean' });
      }

      const session = await getSession(sessionId);
      if (!session) return res.status(404).json({ error: 'Session not found' });

      const updatedSession = await prisma.session.update({
        where: { id: sessionId },
        data: { showTeams },
      });

      await invalidateSessionsCache();
      res.json({ success: true, session: updatedSession });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

router.patch(
  '/:id/teamsLocked',
  authenticateUser,
  loadDbUser,
  requireAdmin,
  async (req, res) => {
    try {
      const sessionId = req.params.id;
      const { teamsLocked } = req.body;

      if (typeof teamsLocked !== 'boolean') {
        return res.status(400).json({ error: 'teamsLocked must be a boolean' });
      }

      const session = await getSession(sessionId);
      if (!session) return res.status(404).json({ error: 'Session not found' });

      const updatedSession = await prisma.session.update({
        where: { id: sessionId },
        data: { teamsLocked },
      });

      await invalidateSessionsCache();
      res.json({ success: true, session: updatedSession });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

router.post(
  '/:id/lockTeams',
  authenticateUser,
  loadDbUser,
  requireAdmin,
  async (req, res) => {
    try {
      const sessionId = req.params.id;
      const { teams, numOfTeams, matchups } = req.body;

      if (!Array.isArray(teams)) {
        return res.status(400).json({ error: 'teams must be an array' });
      }

      if (!numOfTeams || numOfTeams < 2) {
        return res.status(400).json({ error: 'numOfTeams must be at least 2' });
      }

      const session = await getSession(sessionId);
      if (!session) return res.status(404).json({ error: 'Session not found' });

      const lockedTeamsData = {
        teams: teams.map((team) =>
          team.map((player) => ({
            userId: player.user?.id || player.userId,
            attendanceId: player.id,
          })),
        ),
        numOfTeams,
        lockedAt: new Date().toISOString(),
        ...(matchups ? { matchups } : {}),
      };

      const updatedSession = await prisma.session.update({
        where: { id: sessionId },
        data: {
          teamsLocked: true,
          lockedTeams: lockedTeamsData,
        },
      });

      await invalidateSessionsCache();
      res.json({ success: true, session: updatedSession });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

router.patch(
  '/:id/fieldLocation',
  authenticateUser,
  loadDbUser,
  requireAdmin,
  async (req, res) => {
    try {
      const sessionId = req.params.id;
      const { fieldLocation } = req.body;

      if (!fieldLocation) {
        return res.status(400).json({ error: 'fieldLocation is required' });
      }

      const session = await getSession(sessionId);
      if (!session) return res.status(404).json({ error: 'Session not found' });

      const updatedSession = await prisma.session.update({
        where: { id: sessionId },
        data: { fieldLocation },
      });

      await invalidateSessionsCache();
      res.json({ success: true, session: updatedSession });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

router.patch(
  '/:id/time',
  authenticateUser,
  loadDbUser,
  requireAdmin,
  async (req, res) => {
    try {
      const sessionId = req.params.id;
      const { startTime, endTime } = req.body;

      if (!startTime || !endTime) {
        return res
          .status(400)
          .json({ error: 'startTime and endTime are required' });
      }

      const session = await getSession(sessionId);
      if (!session) return res.status(404).json({ error: 'Session not found' });

      const updatedSession = await prisma.session.update({
        where: { id: sessionId },
        data: { startTime, endTime },
      });

      await invalidateSessionsCache();
      res.json({ success: true, session: updatedSession });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },
);

export default router;
