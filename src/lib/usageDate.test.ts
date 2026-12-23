import { expect, it } from "vitest";
import { getUsageDate } from "./usageDate";

it.each([
  ["inverno, 23:59", "2026-01-15T07:59:59Z", "2026-01-14"],
  ["inverno, 00:00", "2026-01-15T08:00:00Z", "2026-01-15"],
  ["horário de verão, 23:59", "2026-07-15T06:59:59Z", "2026-07-14"],
  ["horário de verão, 00:00", "2026-07-15T07:00:00Z", "2026-07-15"],
])("vira o dia à meia-noite do Pacífico (%s)", (_label, moment, expected) => {
  expect(getUsageDate(new Date(moment))).toBe(expected);
});
