import { DUMMY_USERS, MAX_ATTENDANCE } from '@/lib/constants';
import { WAITLIST_STATUS, getWaitlist } from '@/lib/waitlist';

export const PREVIEW_SESSION_ID = 'waitlist-preview-session';
export const PREVIEW_USER = { id: 'preview-user', name: 'You (Preview)' };

export const SCENARIOS = {
  open: { label: 'Spots open', yes: 20, waitlist: 0 },
  lastSpot: { label: 'One spot left', yes: MAX_ATTENDANCE - 1, waitlist: 0 },
  full: { label: 'Full', yes: MAX_ATTENDANCE, waitlist: 0 },
  fullWithWaitlist: {
    label: 'Full with waitlist',
    yes: MAX_ATTENDANCE,
    waitlist: 4,
  },
  teamsPicked: {
    label: 'Teams picked',
    yes: 30,
    waitlist: 3,
    teamsPicked: true,
  },
};

const POSITIONS = ['FWD', 'DEF', 'MID'];
const NUM_TEAMS = 4;

const toLockedTeams = (teams, numOfTeams, matchups) => ({
  teams: teams.map((team) =>
    team.map((player) => ({
      userId: player.user?.id || player.userId,
      attendanceId: player.id,
    })),
  ),
  numOfTeams,
  matchups,
  lockedAt: new Date().toISOString(),
});

const formatDate = (date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');

export function createMockBackend(scenarioKey) {
  let onChange = () => {};
  const scenario = SCENARIOS[scenarioKey];
  let clock = Date.now() - 60 * 60 * 1000;
  const nextTimestamp = () => new Date((clock += 1000)).toISOString();

  const createAttendance = (user, status) => {
    const timestamp = nextTimestamp();
    return {
      id: `attendance-${user.id}`,
      sessionId: PREVIEW_SESSION_ID,
      userId: user.id,
      status,
      createdAt: timestamp,
      updatedAt: timestamp,
      user,
    };
  };

  let attendances = DUMMY_USERS.slice(
    0,
    scenario.yes + scenario.waitlist,
  ).map((user, index) =>
    createAttendance(
      {
        ...user,
        id: `preview-${user.id}`,
        skill: 4 + (index % 6),
        position: POSITIONS[index % POSITIONS.length],
      },
      index < scenario.yes ? 'yes' : WAITLIST_STATUS,
    ),
  );

  const date = new Date();
  date.setDate(date.getDate() + 1);

  let session = {
    id: PREVIEW_SESSION_ID,
    date: formatDate(date),
    dayOfWeek: date.toLocaleDateString('en-US', { weekday: 'long' }),
    startTime: '11:30 AM',
    endTime: '1:00 PM',
    timezone: 'EST',
    fieldLocation: 'Indoor Fields',
    showTeams: false,
    teamsLocked: false,
    lockedTeams: null,
  };

  const goingList = () => attendances.filter((a) => a.status === 'yes');

  if (scenario.teamsPicked) {
    const teams = Array.from({ length: NUM_TEAMS }, () => []);
    goingList().forEach((a, index) => teams[index % NUM_TEAMS].push(a));
    session = {
      ...session,
      showTeams: true,
      teamsLocked: true,
      lockedTeams: toLockedTeams(teams, NUM_TEAMS, [
        { teams: [1, 2], field: 'Indoor Field C (Upper Left Field)' },
        { teams: [3, 4], field: 'Indoor Field D (Upper Right Field)' },
      ]),
    };
  }

  const setStatus = (id, status) => {
    attendances = attendances.map((a) =>
      a.id === id ? { ...a, status, updatedAt: nextTimestamp() } : a,
    );
  };

  const fillOpenSpots = () => {
    if (session.teamsLocked) return;
    const openSpots = Math.max(0, MAX_ATTENDANCE - goingList().length);
    getWaitlist(attendances)
      .slice(0, openSpots)
      .forEach((a) => setStatus(a.id, 'yes'));
  };

  const attend = (requestedStatus) => {
    const existing = attendances.find((a) => a.userId === PREVIEW_USER.id);
    let status = requestedStatus;
    if (status === 'yes' && existing?.status !== 'yes') {
      const mustWait =
        existing?.status === WAITLIST_STATUS ||
        session.teamsLocked ||
        goingList().length >= MAX_ATTENDANCE;
      if (mustWait) status = WAITLIST_STATUS;
    }

    if (!existing) {
      attendances = [...attendances, createAttendance(PREVIEW_USER, status)];
    } else if (existing.status !== status) {
      setStatus(existing.id, status);
    }

    const attendance = attendances.find((a) => a.userId === PREVIEW_USER.id);
    fillOpenSpots();
    return { success: true, attendance };
  };

  const handle = (method, path, body) => {
    if (method === 'GET' && path === '') return { ...session, attendances };
    if (method === 'GET' && path === '/attendances') return { attendances };

    if (method === 'POST' && path === '/attend') return attend(body.status);

    if (method === 'POST' && path === '/attendances/delete') {
      attendances = attendances.filter(
        (a) => !body.attendanceIds.includes(a.id),
      );
      fillOpenSpots();
      return { success: true };
    }

    const promoteMatch = path.match(/^\/waitlist\/([^/]+)\/promote$/);
    if (method === 'POST' && promoteMatch) {
      setStatus(promoteMatch[1], 'yes');
      return { success: true };
    }

    if (method === 'PATCH' && path === '/showTeams') {
      session = { ...session, showTeams: body.showTeams };
      return { success: true };
    }

    if (method === 'POST' && path === '/lockTeams') {
      session = {
        ...session,
        teamsLocked: true,
        lockedTeams: toLockedTeams(body.teams, body.numOfTeams, body.matchups),
      };
      return { success: true };
    }

    return null;
  };

  return {
    getSession: () => ({ ...session, attendances }),

    dropPlayer: () => {
      const player = goingList().find((a) => a.userId !== PREVIEW_USER.id);
      if (!player) return;
      setStatus(player.id, 'no');
      fillOpenSpots();
      onChange();
    },

    install: (listener) => {
      onChange = () => listener({ ...session, attendances });
      const realFetch = window.fetch;

      window.fetch = async (input, init = {}) => {
        const url = typeof input === 'string' ? input : (input?.url ?? '');
        if (!url.includes(PREVIEW_SESSION_ID)) return realFetch(input, init);

        const method = init.method ?? 'GET';
        const [, path] = url.split(`/sessions/${PREVIEW_SESSION_ID}`);
        const body = init.body ? JSON.parse(init.body) : {};
        const result =
          path === undefined ? null : handle(method, path, body);

        if (!result) {
          return Response.json(
            { error: 'Not available in the preview' },
            { status: 501 },
          );
        }
        if (method !== 'GET') onChange();
        return Response.json(result);
      };

      onChange();
      return () => {
        window.fetch = realFetch;
      };
    },
  };
}
