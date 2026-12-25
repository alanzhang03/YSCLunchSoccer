export const WAITLIST_STATUS = 'waitlist';

export function getWaitlist(attendances = []) {
  return attendances
    .filter((a) => a.status === WAITLIST_STATUS)
    .sort(
      (a, b) =>
        new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime(),
    );
}
