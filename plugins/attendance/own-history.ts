import { dateInJst, listAttendance, type AttendanceRow, type SqlDb } from '../data.ts';

/** Recent ledger entries are always scoped to the authenticated subject. */
export function readOwnAttendance(db: SqlDb, userId: string, now: number): AttendanceRow[] {
  return listAttendance(db, { userId, from: dateInJst(now - 29 * 86_400_000), to: dateInJst(now) });
}
