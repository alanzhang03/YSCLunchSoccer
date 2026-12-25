import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ATTENDANCE,
  WAITLIST_STATUS,
  promoteFromWaitlist,
  resolveRsvpStatus,
} from '../src/lib/waitlist.js';

const OPEN_SESSION = { id: 's1', teamsLocked: false, lockedTeams: null };
const LOCKED_SESSION = { id: 's1', teamsLocked: true, lockedTeams: { teams: [] } };

function createTx({ session = OPEN_SESSION, going = 0, waitlist = [] } = {}) {
  const attendances = [
    ...Array.from({ length: going }, (_, i) => ({
      id: `yes-${i}`,
      status: 'yes',
      updatedAt: 0,
    })),
    ...waitlist.map(([id, updatedAt]) => ({
      id,
      status: WAITLIST_STATUS,
      updatedAt,
    })),
  ];
  const withStatus = (status) => attendances.filter((a) => a.status === status);

  return {
    withStatus,
    $queryRaw: async () => [],
    session: { findUnique: async () => session },
    attendance: {
      count: async ({ where }) => withStatus(where.status).length,
      findMany: async ({ where, orderBy, take }) => {
        assert.deepEqual(orderBy, { updatedAt: 'asc' });
        return withStatus(where.status)
          .sort((a, b) => a.updatedAt - b.updatedAt)
          .slice(0, take);
      },
      updateMany: async ({ where, data }) => {
        attendances
          .filter((a) => where.id.in.includes(a.id))
          .forEach((a) => Object.assign(a, data));
      },
    },
  };
}

test('the last open spot is a yes', async () => {
  const tx = createTx({ going: MAX_ATTENDANCE - 1 });
  assert.equal(await resolveRsvpStatus(tx, OPEN_SESSION, 'yes', null), 'yes');
});

test('a yes on a full session joins the waitlist', async () => {
  const tx = createTx({ going: MAX_ATTENDANCE });
  assert.equal(
    await resolveRsvpStatus(tx, OPEN_SESSION, 'yes', null),
    WAITLIST_STATUS,
  );
});

test('a yes after teams are picked joins the waitlist', async () => {
  const tx = createTx({ session: LOCKED_SESSION, going: 10 });
  assert.equal(
    await resolveRsvpStatus(tx, LOCKED_SESSION, 'yes', null),
    WAITLIST_STATUS,
  );
});

test('teams picked after the session was loaded still count', async () => {
  const tx = createTx({ session: LOCKED_SESSION, going: 10 });
  assert.equal(
    await resolveRsvpStatus(tx, OPEN_SESSION, 'yes', null),
    WAITLIST_STATUS,
  );
});

test('a player already going keeps their spot', async () => {
  const tx = createTx({ going: MAX_ATTENDANCE });
  assert.equal(
    await resolveRsvpStatus(tx, OPEN_SESSION, 'yes', { status: 'yes' }),
    'yes',
  );
});

test('no and maybe are never waitlisted', async () => {
  const tx = createTx({ going: MAX_ATTENDANCE });
  for (const status of ['no', 'maybe']) {
    assert.equal(
      await resolveRsvpStatus(tx, OPEN_SESSION, status, null),
      status,
    );
  }
});

test('open spots go to whoever has waited longest', async () => {
  const tx = createTx({
    going: MAX_ATTENDANCE - 2,
    waitlist: [
      ['third', 3],
      ['first', 1],
      ['second', 2],
    ],
  });
  assert.deepEqual(await promoteFromWaitlist(tx, 's1'), ['first', 'second']);
  assert.equal(tx.withStatus('yes').length, MAX_ATTENDANCE);
  assert.deepEqual(
    tx.withStatus(WAITLIST_STATUS).map((a) => a.id),
    ['third'],
  );
});

test('nobody is promoted while the session is full', async () => {
  const tx = createTx({ going: MAX_ATTENDANCE, waitlist: [['first', 1]] });
  assert.deepEqual(await promoteFromWaitlist(tx, 's1'), []);
});

test('nobody is promoted automatically once teams are picked', async () => {
  const tx = createTx({
    session: LOCKED_SESSION,
    going: 10,
    waitlist: [['first', 1]],
  });
  assert.deepEqual(await promoteFromWaitlist(tx, 's1'), []);
});
