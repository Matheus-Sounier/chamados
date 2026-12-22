import { describe, expect, it } from "vitest";
import { businessMsBetween, isPriority, waitingMs } from "../../src/shared/business-hours.js";
import type { BusinessHours } from "../../src/shared/types.js";

const MIN = 60_000;
// Manaus is UTC-4. 2026-12-21 is a Monday.
const hours: BusinessHours = {
  start: "08:00",
  end: "18:00",
  workdays: [1, 2, 3, 4, 5],
  holidays: [],
  utcOffsetMinutes: -240,
};
const local = (iso: string) => new Date(`${iso}-04:00`);

describe("businessMsBetween", () => {
  it("counts time inside business hours", () => {
    expect(businessMsBetween(local("2026-12-21T09:00"), local("2026-12-21T09:25"), hours)).toBe(25 * MIN);
  });

  it("ignores time before opening and after closing", () => {
    expect(businessMsBetween(local("2026-12-21T07:00"), local("2026-12-21T08:10"), hours)).toBe(10 * MIN);
    expect(businessMsBetween(local("2026-12-21T17:55"), local("2026-12-21T20:00"), hours)).toBe(5 * MIN);
  });

  it("skips the night: 17:55 to 08:05 next day is 10 minutes", () => {
    expect(businessMsBetween(local("2026-12-21T17:55"), local("2026-12-22T08:05"), hours)).toBe(10 * MIN);
  });

  it("skips weekends (Fri 17:50 to Mon 08:10)", () => {
    expect(businessMsBetween(local("2026-12-18T17:50"), local("2026-12-21T08:10"), hours)).toBe(20 * MIN);
  });

  it("skips holidays (Thu 17:55 to Mon 08:05 over a Friday holiday)", () => {
    const withHoliday = { ...hours, holidays: ["2026-12-25"] };
    expect(businessMsBetween(local("2026-12-24T17:55"), local("2026-12-28T08:05"), withHoliday)).toBe(10 * MIN);
  });

  it("returns zero when end precedes start", () => {
    expect(businessMsBetween(local("2026-12-21T10:00"), local("2026-12-21T09:00"), hours)).toBe(0);
  });

  it("honors the configured UTC offset", () => {
    const utc = { ...hours, utcOffsetMinutes: 0 };
    expect(businessMsBetween(local("2026-12-21T09:00"), local("2026-12-21T09:30"), utc)).toBe(30 * MIN);
    expect(businessMsBetween(local("2026-12-21T05:00"), local("2026-12-21T05:30"), utc)).toBe(30 * MIN);
    expect(businessMsBetween(local("2026-12-21T05:00"), local("2026-12-21T05:30"), hours)).toBe(0);
  });
});

describe("isPriority", () => {
  const base = {
    status: "pending" as const,
    receivedAt: local("2026-12-21T09:00").toISOString(),
    acceptedAt: null,
    priorityClearedAt: null,
  };

  it("is not flagged before the threshold", () => {
    expect(isPriority(base, hours, 10, local("2026-12-21T09:09"))).toBe(false);
  });

  it("is flagged at the threshold when nobody accepted", () => {
    expect(isPriority(base, hours, 10, local("2026-12-21T09:10"))).toBe(true);
  });

  it("does not flag a night request until 10 business minutes pass", () => {
    const night = { ...base, receivedAt: local("2026-12-21T22:00").toISOString() };
    expect(isPriority(night, hours, 10, local("2026-12-22T08:05"))).toBe(false);
    expect(isPriority(night, hours, 10, local("2026-12-22T08:10"))).toBe(true);
  });

  it("stays unflagged when accepted in time", () => {
    const accepted = { ...base, status: "in_progress" as const, acceptedAt: local("2026-12-21T09:05").toISOString() };
    expect(isPriority(accepted, hours, 10, local("2026-12-21T15:00"))).toBe(false);
    expect(waitingMs(accepted, hours, local("2026-12-21T15:00"))).toBe(5 * MIN);
  });

  it("stays flagged after a late acceptance until cleared", () => {
    const late = { ...base, status: "in_progress" as const, acceptedAt: local("2026-12-21T09:30").toISOString() };
    expect(isPriority(late, hours, 10, local("2026-12-21T15:00"))).toBe(true);
    expect(isPriority({ ...late, priorityClearedAt: local("2026-12-21T10:00").toISOString() }, hours, 10, local("2026-12-21T15:00"))).toBe(false);
  });

  it("never flags closed tickets", () => {
    for (const status of ["concluded", "rejected"] as const) {
      expect(isPriority({ ...base, status }, hours, 10, local("2026-12-21T17:00"))).toBe(false);
    }
  });

  it("uses the configured threshold", () => {
    expect(isPriority(base, hours, 30, local("2026-12-21T09:20"))).toBe(false);
    expect(isPriority(base, hours, 30, local("2026-12-21T09:30"))).toBe(true);
  });
});
