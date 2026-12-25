'use client';

import { useEffect, useMemo, useState } from 'react';
import SessionCard from '@/components/sessions/SessionCard';
import TeamDisplay from '@/components/sessions/TeamDisplay';
import { AuthContext } from '@/contexts/AuthContext';
import {
  PREVIEW_SESSION_ID,
  PREVIEW_USER,
  SCENARIOS,
  createMockBackend,
} from './mockBackend';
import styles from './WaitlistPreview.module.scss';

const PreviewSession = ({ scenario, isAdmin }) => {
  const [backend] = useState(() => createMockBackend(scenario));
  const [session, setSession] = useState(null);
  const [teamsKey, setTeamsKey] = useState(0);

  const auth = useMemo(
    () => ({ user: { ...PREVIEW_USER, isAdmin }, loading: false }),
    [isAdmin],
  );

  useEffect(() => backend.install(setSession), [backend]);

  if (!session) return null;

  const refreshTeams = () => setTeamsKey((key) => key + 1);

  return (
    <AuthContext.Provider value={auth}>
      <div className={styles.actions}>
        <button
          type='button'
          onClick={() => {
            backend.dropPlayer();
            refreshTeams();
          }}
        >
          Make a player drop out
        </button>
        <button type='button' onClick={refreshTeams}>
          Refresh teams section
        </button>
      </div>
      <SessionCard
        sessionData={session}
        onAttendanceUpdate={() => setSession(backend.getSession())}
      />
      <TeamDisplay key={teamsKey} sessionId={PREVIEW_SESSION_ID} />
    </AuthContext.Provider>
  );
};

export default function WaitlistPreview() {
  const [scenario, setScenario] = useState('fullWithWaitlist');
  const [isAdmin, setIsAdmin] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  return (
    <main className={styles.page}>
      <div className={styles.content}>
        <section className={styles.panel}>
          <h1>Waitlist preview</h1>
          <p>Fake players only. Nothing here is saved or texted to anyone.</p>
          <div className={styles.controls}>
            <label>
              Scenario
              <select
                value={scenario}
                onChange={(e) => setScenario(e.target.value)}
              >
                {Object.entries(SCENARIOS).map(([key, { label }]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              View as
              <select
                value={isAdmin ? 'admin' : 'player'}
                onChange={(e) => setIsAdmin(e.target.value === 'admin')}
              >
                <option value='player'>Player</option>
                <option value='admin'>Admin</option>
              </select>
            </label>
            <button type='button' onClick={() => setResetKey((k) => k + 1)}>
              Reset
            </button>
          </div>
        </section>
        <PreviewSession
          key={`${scenario}-${resetKey}`}
          scenario={scenario}
          isAdmin={isAdmin}
        />
      </div>
    </main>
  );
}
