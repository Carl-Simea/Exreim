export const NY = "America/New_York";
export const CHI = "America/Chicago";

/** Wall-clock time in a timezone -> real Date. `day` is a UTC-midnight date for that calendar day. */
export function zoned(day: Date, hour: number, minute: number, tz: string): Date {
  const guess = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute));
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(guess)
      .map((p) => [p.type, p.value]),
  );
  const asIfUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return new Date(guess.getTime() - (asIfUtc - guess.getTime()));
}

/** Today's calendar date in New York, as a UTC-midnight Date (for use with zoned()). */
export function todayNY(now = new Date()): Date {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: NY }).format(now);
  return new Date(`${ymd}T00:00:00Z`);
}

/** Midnight today in New York, as an instant. */
export function startOfTodayNY(now = new Date()): Date {
  return zoned(todayNY(now), 0, 0, NY);
}
