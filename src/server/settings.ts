import { z } from "zod";
import type { Queryable } from "./db/db.js";
import type { Settings } from "../shared/types.js";

const hhmm = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, "Use o formato HH:MM (de 00:00 a 24:00)");

export const settingsSchema = z
  .object({
    priorityMinutes: z.number().int().min(1).max(24 * 60),
    businessHours: z.object({
      start: hhmm,
      end: hhmm,
      workdays: z.array(z.number().int().min(0).max(6)).max(7),
      holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use o formato AAAA-MM-DD")).max(366),
      utcOffsetMinutes: z.number().int().min(-720).max(840),
    }),
    categories: z.array(z.string().trim().min(1).max(60)).max(50),
    sectors: z.array(z.string().trim().min(1).max(60)).min(1, "Cadastre pelo menos um setor.").max(100),
    units: z.array(z.string().trim().min(1).max(60)).min(1, "Cadastre pelo menos uma unidade.").max(50),
  })
  .refine((s) => s.businessHours.end > s.businessHours.start, {
    message: "O fim do expediente precisa ser depois do início.",
    path: ["businessHours", "end"],
  });

/** Loads and validates all settings from the key/value table. */
export async function getSettings(db: Queryable): Promise<Settings> {
  const { rows } = await db.query<{ name: string; value: string }>("select name, value from settings");
  const map = new Map(rows.map((r) => [r.name, JSON.parse(r.value) as unknown]));
  return settingsSchema.parse({
    priorityMinutes: map.get("priority_minutes"),
    businessHours: map.get("business_hours"),
    categories: map.get("categories"),
    sectors: map.get("sectors"),
    units: map.get("units"),
  });
}

/** Validates, normalizes (dedupe/sort) and upserts every setting. */
export async function saveSettings(db: Queryable, settings: Settings): Promise<Settings> {
  const valid = settingsSchema.parse(settings);
  valid.businessHours.workdays = [...new Set(valid.businessHours.workdays)].sort();
  valid.businessHours.holidays = [...new Set(valid.businessHours.holidays)].sort();
  for (const [key, value] of [
    ["priority_minutes", valid.priorityMinutes],
    ["business_hours", valid.businessHours],
    ["categories", valid.categories],
    ["sectors", valid.sectors],
    ["units", valid.units],
  ] as const) {
    await db.query(
      `update settings set value = $2 where name = $1;
       if @@rowcount = 0 insert into settings (name, value) values ($1, $2);`,
      [key, JSON.stringify(value)],
    );
  }
  return valid;
}
