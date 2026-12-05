import { daysBetween, localDay, localNoon, msToNextDay, shiftDays, shiftMonths } from './dates';

describe('calendar days', () => {
  test('localDay is the calendar day where the device is, not the UTC day', () => {
    expect(localDay(new Date(2026, 8, 22, 0, 30))).toBe('2026-09-22');
    expect(localDay(new Date(2026, 8, 22, 23, 30))).toBe('2026-09-22');
  });

  test('localNoon is noon of the calendar day where the device is, its day unmoved by DST', () => {
    for (const day of ['2026-09-26', '2026-09-27', '2026-12-31']) {
      const noon = localNoon(day);
      expect(localDay(noon)).toBe(day);
      expect(noon.getHours()).toBe(12);
    }
  });

  test('shiftDays crosses month and year boundaries', () => {
    expect(shiftDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDays('2025-12-31', 1)).toBe('2026-01-01');
  });

  test('shiftMonths keeps the day of the month, clamped to the last day of a shorter month', () => {
    expect(shiftMonths('2025-03-31', 24)).toBe('2027-03-31');
    expect(shiftMonths('2025-08-31', 18)).toBe('2027-02-28');
    expect(shiftMonths('2024-01-31', 1)).toBe('2024-02-29');
  });

  test('daysBetween counts calendar days, unmoved by the DST change in between', () => {
    expect(daysBetween('2026-09-26', '2026-09-28')).toBe(2);
    expect(daysBetween('2026-09-28', '2026-09-26')).toBe(-2);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
  });

  test('msToNextDay runs to the next local midnight, an hour short across the DST change', () => {
    const hour = 60 * 60 * 1000;
    expect(msToNextDay(new Date(2026, 8, 22, 23, 30))).toBe(hour / 2);
    expect(msToNextDay(new Date(2026, 8, 27, 1))).toBe(22 * hour);
  });
});
