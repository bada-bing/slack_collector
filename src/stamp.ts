// When a row on the Activity feed last moved, as far as its stamp says.
//
// The feed dates a row only by rendering it, and how precisely depends on how
// old it is: "25 mins" within the hour, a clock time for the rest of today,
// then "Yesterday", a weekday, and a date. So a stamp names a moment, a minute
// or only a day, and a message can be shown to be as new as its row only as
// far as the stamp goes.

import type { Message } from "./domain/message.ts";

/** The run a stamp was read in: its local date, and the moment it read. */
type Run = { date: string; at: string };

/** What a stamp says, as precisely as it says it. */
export type Moment = { day: string; minute?: string } | { epoch: number };

const CLOCK = /^(\d{1,2})[:.](\d{2})$/;
const RELATIVE = /^(\d+) mins?$/;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const DATE = new RegExp(`^(${MONTHS.join("|")})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,\\s*(\\d{4}))?$`);

const pad = (n: number | string) => String(n).padStart(2, "0");

/** A date so many days from another, both YYYY-MM-DD. Counted in UTC so that
 *  a change of clocks cannot move a day. */
function shift(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The moment a stamp names, or null for a stamp this does not know — which
 *  a caller treats as saying nothing, never as a guess. */
export function momentOf(stamp: string | null | undefined, run: Run): Moment | null {
  const s = (stamp ?? "").trim();
  let m: RegExpExecArray | null;
  if ((m = CLOCK.exec(s))) return { day: run.date, minute: `${pad(m[1]!)}:${m[2]}` };
  // "25 mins" is rounded down, so the row moved at most a minute before that.
  if ((m = RELATIVE.exec(s))) return { epoch: Date.parse(run.at) / 1000 - (Number(m[1]) + 1) * 60 };
  if (s === "Yesterday") return { day: shift(run.date, -1) };
  // A weekday is within the last week, and never today or yesterday, which
  // the feed names otherwise.
  const weekday = WEEKDAYS.indexOf(s);
  if (weekday >= 0) {
    for (let back = 1; back <= 7; back++) {
      const day = shift(run.date, -back);
      if (new Date(`${day}T00:00:00Z`).getUTCDay() === weekday) return { day };
    }
  }
  // A date without a year is the latest one that is not after the run.
  if ((m = DATE.exec(s))) {
    const year = m[3] ? Number(m[3]) : Number(run.date.slice(0, 4));
    const day = `${year}-${pad(MONTHS.indexOf(m[1]!) + 1)}-${pad(m[2]!)}`;
    return { day: !m[3] && day > run.date ? `${year - 1}${day.slice(4)}` : day };
  }
  return null;
}

/** Whether a message is at least as new as its row's stamp. Where the stamp
 *  names only a day, a message from that same day cannot be told apart from an
 *  earlier one, so it does not count as covering it. */
export function covers(message: Message, stamp: string | null | undefined, run: Run): boolean {
  const moment = momentOf(stamp, run);
  if (!moment) return false;
  if ("epoch" in moment) return Number(message.ts) >= moment.epoch;
  const day = message.at.slice(0, 10);
  if (day !== moment.day) return day > moment.day;
  return moment.minute !== undefined && message.at.slice(11, 16) >= moment.minute;
}
