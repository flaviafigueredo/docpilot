// A cota diária do Gemini zera à meia-noite do Pacífico, então os limites do demo viram o dia junto com ela.
const usageDateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// Devolve o dia no fuso do Pacífico, como getUsageDate(new Date("2026-01-15T07:59:00Z")) => "2026-01-14".
export function getUsageDate(date: Date): string {
  const parts = new Map(usageDateFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
}
