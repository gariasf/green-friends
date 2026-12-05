export function localDay(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export function localNoon(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date, 12);
}

export function localTime(at: Date): string {
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

export function msToNextDay(at: Date): number {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime() - at.getTime();
}

export function shiftDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  // Noon, so a DST hour lost or gained cannot move the result onto another day.
  return localDay(new Date(year, month - 1, date + days, 12));
}

export function shiftMonths(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const lastOfTarget = new Date(year, month - 1 + months + 1, 0, 12).getDate();
  return localDay(new Date(year, month - 1 + months, Math.min(date, lastOfTarget), 12));
}

const DAY_MS = 86_400_000;

export function daysBetween(from: string, to: string): number {
  // Both days at UTC midnight, so no DST change in between can leave a fraction.
  return Math.round((utcMidnight(to) - utcMidnight(from)) / DAY_MS);
}

export function isoWeek(day: string): string {
  const midnight = new Date(utcMidnight(day));
  const daysToThursday = 3 - ((midnight.getUTCDay() + 6) % 7);
  const thursday = new Date(midnight.getTime() + daysToThursday * DAY_MS);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY_MS)) + 1;
  return `${year}-W${pad(week)}`;
}

export function isCalendarDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && shiftDays(value, 0) === value;
}

export function checkPastOrToday(day: string, today: string): void {
  if (!isCalendarDay(day)) throw new Error(`Not a calendar day: ${day}`);
  if (day > today) throw new Error(`${day} is in the future`);
}

function utcMidnight(day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  return Date.UTC(year, month - 1, date);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
