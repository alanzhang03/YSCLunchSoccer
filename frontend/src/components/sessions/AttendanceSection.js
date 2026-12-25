'use client';
import { useEffect, useState } from 'react';
import styles from './SessionCard.module.scss';
import Avatar from '@/components/ui/Avatar';
import PlayerLink from '@/components/ui/PlayerLink';
import { deleteAttendances, promoteFromWaitlist } from '@/lib/api';
import { getWaitlist } from '@/lib/waitlist';
import { DUMMY_USERS, PAYMENTS_ENABLED } from '@/lib/constants';

const USE_DUMMY_DATA = false;

const generateDummyAttendances = () => {
  const dummyYes = DUMMY_USERS.slice(0, 10).map((user, index) => ({
    id: `dummy-yes-${index + 1}`,
    userId: user.id,
    user: user,
    status: 'yes',
  }));

  const dummyMaybe = DUMMY_USERS.slice(8, 14).map((user, index) => ({
    id: `dummy-maybe-${index + 1}`,
    userId: user.id,
    user: user,
    status: 'maybe',
  }));

  const dummyNo = DUMMY_USERS.slice(12, 18).map((user, index) => ({
    id: `dummy-no-${index + 1}`,
    userId: user.id,
    user: user,
    status: 'no',
  }));

  return { yes: dummyYes, maybe: dummyMaybe, no: dummyNo, waitlist: [] };
};

const getAttendanceList = (sessionData) => {
  if (USE_DUMMY_DATA) {
    return generateDummyAttendances();
  }

  if (!sessionData?.attendances || sessionData.attendances.length === 0) {
    return null;
  }

  return {
    yes: sessionData.attendances.filter((a) => a.status === 'yes'),
    no: sessionData.attendances.filter((a) => a.status === 'no'),
    maybe: sessionData.attendances.filter((a) => a.status === 'maybe'),
    waitlist: getWaitlist(sessionData.attendances),
  };
};

const AttendanceSection = ({
  sessionData,
  isAdmin,
  allPaymentStatuses,
  onTogglePaymentStatus,
  onAttendanceUpdate,
}) => {
  const [expandedSections, setExpandedSections] = useState({
    yes: false,
    waitlist: false,
    maybe: false,
    no: false,
  });
  const [promotingId, setPromotingId] = useState(null);
  const [isRemoveMode, setIsRemoveMode] = useState(false);
  const [selectedAttendanceIds, setSelectedAttendanceIds] = useState(new Set());
  const [isDeletingAttendances, setIsDeletingAttendances] = useState(false);

  const attendanceList = getAttendanceList(sessionData);

  const toggleSection = (section) => {
    setExpandedSections((prev) => ({
      ...prev,
      [section]: !prev[section],
    }));
  };

  const toggleSelectAttendance = (attendanceId) => {
    setSelectedAttendanceIds((prev) => {
      const next = new Set(prev);
      next.has(attendanceId)
        ? next.delete(attendanceId)
        : next.add(attendanceId);
      return next;
    });
  };

  const handleDeleteSelected = async () => {
    if (!isAdmin || !sessionData?.id || selectedAttendanceIds.size === 0)
      return;

    const count = selectedAttendanceIds.size;
    const confirmed = window.confirm(
      `Are you sure you want to remove ${count} ${
        count === 1 ? 'attendee' : 'attendees'
      }? This action cannot be undone.`,
    );

    if (!confirmed) return;

    try {
      setIsDeletingAttendances(true);
      const attendanceIdsArray = Array.from(selectedAttendanceIds);
      await deleteAttendances(sessionData.id, attendanceIdsArray);

      setSelectedAttendanceIds(new Set());
      setIsRemoveMode(false);

      if (onAttendanceUpdate) {
        setTimeout(() => {
          onAttendanceUpdate();
        }, 100);
      }
    } catch (error) {
      console.error('Error deleting attendances:', error);
      alert(error.message || 'Failed to delete attendees. Please try again.');
    } finally {
      setIsDeletingAttendances(false);
    }
  };

  const handlePromote = async (attendance) => {
    if (!isAdmin || promotingId) return;
    const name = attendance.user?.name ?? 'this player';
    const confirmed = window.confirm(
      sessionData.teamsLocked
        ? `Add ${name} to the game? They'll be placed on the smallest team.`
        : `Add ${name} to the game?`,
    );
    if (!confirmed) return;

    try {
      setPromotingId(attendance.id);
      await promoteFromWaitlist(sessionData.id, attendance.id);
      if (onAttendanceUpdate) setTimeout(() => onAttendanceUpdate(), 100);
    } catch (error) {
      console.error('Error promoting from waitlist:', error);
      alert(error.message || 'Failed to add player from waitlist');
    } finally {
      setPromotingId(null);
    }
  };

  const renderAttendanceItems = (attendances, section) => {
    if (!attendances || attendances.length === 0) return null;

    const shouldTruncate = attendances.length > 3;
    const isExpanded = expandedSections[section];
    const displayCount = shouldTruncate && !isExpanded ? 3 : attendances.length;
    const displayedAttendances = attendances.slice(0, displayCount);
    const remainingCount = attendances.length - displayCount;

    return (
      <>
        {displayedAttendances.map((attendance, index) => {
          const userHasPaid = isAdmin && allPaymentStatuses[attendance.userId];

          return (
            <div
              key={attendance.id}
              className={`${styles.attendanceItem} ${
                isRemoveMode && selectedAttendanceIds.has(attendance.id)
                  ? styles.selected
                  : ''
              } ${isRemoveMode ? styles.clickable : ''}`}
              onClick={() =>
                isRemoveMode && toggleSelectAttendance(attendance.id)
              }
            >
              {isRemoveMode && (
                <input
                  type='checkbox'
                  checked={selectedAttendanceIds.has(attendance.id)}
                  readOnly
                />
              )}

              {section === 'waitlist' && (
                <span className={styles.waitlistPosition}>#{index + 1}</span>
              )}
              <span className={styles.attendeeName}>
                <PlayerLink
                  userId={isRemoveMode ? null : attendance.userId}
                  className={styles.attendeeLink}
                >
                  <Avatar
                    user={attendance.user ?? { id: attendance.userId }}
                    size={20}
                  />
                  {attendance.user?.name ?? `User ${attendance.userId}`}
                </PlayerLink>
                {isAdmin && attendance.user?.position && (
                  <span className={styles.positionBadge}>
                    {attendance.user.position}
                  </span>
                )}
              </span>
              {PAYMENTS_ENABLED && isAdmin && (
                <span
                  className={
                    userHasPaid ? styles.userPaidBadge : styles.userUnpaidBadge
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePaymentStatus(attendance.userId, userHasPaid);
                  }}
                  style={{ cursor: 'pointer' }}
                  title='Click to toggle payment status'
                >
                  {userHasPaid ? 'Paid ✓' : 'Not paid ✗'}
                </span>
              )}
              {section === 'waitlist' && isAdmin && !isRemoveMode && (
                <button
                  type='button'
                  className={styles.promoteButton}
                  disabled={promotingId !== null}
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePromote(attendance);
                  }}
                >
                  {promotingId === attendance.id ? 'Adding…' : 'Add to game'}
                </button>
              )}
            </div>
          );
        })}
        {shouldTruncate && (
          <button
            className={styles.viewMoreButton}
            onClick={() => toggleSection(section)}
            type='button'
          >
            {isExpanded ? `View Less` : `View More (${remainingCount} more)`}
          </button>
        )}
      </>
    );
  };

  if (!attendanceList) {
    if (!USE_DUMMY_DATA && sessionData.attendances?.length === 0) {
      return (
        <div className={styles.attendanceList}>
          <div className={styles.noAttendances}>No RSVPs yet</div>
        </div>
      );
    }
    return null;
  }

  return (
    <div className={styles.attendanceList}>
      <div className={styles.attendeRemoveCont}>
        <h3 className={styles.attendanceListTitle}>
          Attendees ({attendanceList.yes.length || 0})
        </h3>
        {isAdmin && (
          <div className={styles.removeControls}>
            {isRemoveMode && selectedAttendanceIds.size > 0 && (
              <button
                className={styles.deleteSelectedButton}
                onClick={handleDeleteSelected}
                disabled={isDeletingAttendances}
                type='button'
              >
                {isDeletingAttendances
                  ? 'Deleting...'
                  : `Delete Selected (${selectedAttendanceIds.size})`}
              </button>
            )}
            <button
              className={styles.removeAttendesButton}
              onClick={() => {
                setIsRemoveMode((prev) => !prev);
                setSelectedAttendanceIds(new Set());
              }}
              type='button'
            >
              {isRemoveMode ? 'Cancel' : 'Remove Attendees'}
            </button>
          </div>
        )}
      </div>

      {attendanceList.yes.length > 0 && (
        <div className={styles.attendanceGroup}>
          <div className={styles.attendanceGroupHeader}>
            <span className={styles.statusBadgeYes}>
              Yes ({attendanceList.yes.length})
            </span>
          </div>
          <div className={styles.attendanceNames}>
            {renderAttendanceItems(attendanceList.yes, 'yes')}
          </div>
        </div>
      )}

      {attendanceList.waitlist.length > 0 && (
        <div className={styles.attendanceGroup}>
          <div className={styles.attendanceGroupHeader}>
            <span className={styles.statusBadgeWaitlist}>
              Waitlist ({attendanceList.waitlist.length})
            </span>
          </div>
          <div className={styles.attendanceNames}>
            {renderAttendanceItems(attendanceList.waitlist, 'waitlist')}
          </div>
        </div>
      )}

      {attendanceList.maybe.length > 0 && (
        <div className={styles.attendanceGroup}>
          <div className={styles.attendanceGroupHeader}>
            <span className={styles.statusBadgeMaybe}>
              Maybe ({attendanceList.maybe.length})
            </span>
          </div>
          <div className={styles.attendanceNames}>
            {renderAttendanceItems(attendanceList.maybe, 'maybe')}
          </div>
        </div>
      )}

      {attendanceList.no.length > 0 && (
        <div className={styles.attendanceGroup}>
          <div className={styles.attendanceGroupHeader}>
            <span className={styles.statusBadgeNo}>
              Can&apos;t Make It ({attendanceList.no.length})
            </span>
          </div>
          <div className={styles.attendanceNames}>
            {renderAttendanceItems(attendanceList.no, 'no')}
          </div>
        </div>
      )}
    </div>
  );
};

export default AttendanceSection;
