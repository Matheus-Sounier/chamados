import type { BusinessHours, Ticket } from "./types.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function parseHHMM(value: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error(`Invalid time: ${value}`);
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  if (minutes > 24 * 60) throw new Error(`Invalid time: ${value}`);
  return minutes;
}

/**
 * Business-time milliseconds between `from` and `to`: only configured workdays,
 * excluding holidays, inside the daily start–end window, in the company's UTC offset.
 */
export function businessMsBetween(from: Date, to: Date, hours: BusinessHours): number {
  if (to.getTime() <= from.getTime()) return 0;
  const offset = hours.utcOffsetMinutes * MINUTE;
  const startMin = parseHHMM(hours.start);
  const endMin = parseHHMM(hours.end);
  if (endMin <= startMin) return 0;
  const holidays = new Set(hours.holidays);
  const workdays = new Set(hours.workdays);

  // Shift timestamps so that UTC getters return company-local wall time.
  const fromLocal = from.getTime() + offset;
  const toLocal = to.getTime() + offset;
  let dayStart = Math.floor(fromLocal / DAY) * DAY;
  let total = 0;

  while (dayStart < toLocal) {
    const day = new Date(dayStart);
    const iso = day.toISOString().slice(0, 10);
    if (workdays.has(day.getUTCDay()) && !holidays.has(iso)) {
      const windowStart = Math.max(dayStart + startMin * MINUTE, fromLocal);
      const windowEnd = Math.min(dayStart + endMin * MINUTE, toLocal);
      if (windowEnd > windowStart) total += windowEnd - windowStart;
    }
    dayStart += DAY;
  }
  return total;
}

type PriorityInput = Pick<Ticket, "status" | "receivedAt" | "acceptedAt" | "priorityClearedAt">;

/** Business time from message arrival until an admin accepted the ticket (or until `now` while pending). */
export function waitingMs(ticket: PriorityInput, hours: BusinessHours, now: Date): number {
  const end = ticket.acceptedAt ? new Date(ticket.acceptedAt) : now;
  return businessMsBetween(new Date(ticket.receivedAt), end, hours);
}

/**
 * Priority flag: nobody accepted the ticket within `priorityMinutes` of business time.
 * The flag persists after acceptance until an admin clears it (with a reason) or the
 * ticket is closed.
 */
export function isPriority(
  ticket: PriorityInput,
  hours: BusinessHours,
  priorityMinutes: number,
  now: Date,
): boolean {
  if (ticket.status !== "pending" && ticket.status !== "in_progress") return false;
  if (ticket.priorityClearedAt) return false;
  return waitingMs(ticket, hours, now) >= priorityMinutes * MINUTE;
}
