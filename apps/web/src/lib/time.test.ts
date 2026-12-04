import { describe, expect, it } from 'vitest';
import { addDays, formatRange, localHint, zoned, zonedToUtc } from './time';

describe('zonedToUtc', () => {
  it.each([
    ['London winter = UTC', '2030-03-05', '10:00', 'Europe/London', '2030-03-05T10:00:00.000Z'],
    ['London summer = UTC+1', '2030-07-01', '10:00', 'Europe/London', '2030-07-01T09:00:00.000Z'],
    ['Jerusalem', '2030-03-05', '08:00', 'Asia/Jerusalem', '2030-03-05T06:00:00.000Z'],
    ['New York', '2030-01-15', '09:30', 'America/New_York', '2030-01-15T14:30:00.000Z'],
    ['half-hour zone', '2030-01-15', '09:00', 'Asia/Kolkata', '2030-01-15T03:30:00.000Z'],
    [
      'day before London spring-forward',
      '2030-03-30',
      '23:00',
      'Europe/London',
      '2030-03-30T23:00:00.000Z',
    ],
    [
      'after London spring-forward',
      '2030-03-31',
      '03:00',
      'Europe/London',
      '2030-03-31T02:00:00.000Z',
    ],
    [
      'London autumn overlap picks the first 01:30',
      '2030-10-27',
      '01:30',
      'Europe/London',
      '2030-10-27T00:30:00.000Z',
    ],
  ])('%s', (_n, date, time, tz, iso) => {
    expect(zonedToUtc(date, time, tz).toISOString()).toBe(iso);
  });

  it('a time in the spring-forward gap lands just after it, never before', () => {
    const d = zonedToUtc('2030-03-31', '01:30', 'Europe/London');
    expect(d.getTime()).toBeGreaterThanOrEqual(Date.parse('2030-03-31T01:00:00Z'));
  });

  it('round-trips with zoned() for every half hour of a DST day', () => {
    for (let m = 0; m < 24 * 60; m += 30) {
      const time = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      if (time === '01:00' || time === '01:30') continue; // these don't exist on 31 Mar in London
      expect(zoned(zonedToUtc('2030-03-31', time, 'Europe/London'), 'Europe/London').time).toBe(
        time,
      );
    }
  });
});

describe('formatting', () => {
  it('formats a range in the resource zone, and hints the viewer zone when different', () => {
    expect(formatRange('2030-03-05T10:00:00Z', '2030-03-05T11:00:00Z', 'Europe/London')).toBe(
      'Tue 5 Mar, 10:00–11:00',
    );
    expect(
      localHint('2030-03-05T10:00:00Z', '2030-03-05T11:00:00Z', 'Europe/London', 'Europe/London'),
    ).toBe('');
    expect(
      localHint('2030-03-05T10:00:00Z', '2030-03-05T11:00:00Z', 'Europe/London', 'Asia/Jerusalem'),
    ).toBe('(Tue 5 Mar, 12:00–13:00 your time)');
  });

  it('addDays crosses months and years', () => {
    expect(addDays('2030-12-31', 1)).toBe('2031-01-01');
    expect(addDays('2030-03-01', -1)).toBe('2030-02-28');
  });
});
