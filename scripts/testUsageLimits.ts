import { hashIp } from "../src/lib/ipHash";
import type { UsageLimits } from "../src/lib/usageLimits";
import { globalUsageKey, reserveUsage, UsageLimitError, usageLimitsTableName } from "../src/lib/usageReservation";
import { closeVectorStorePool, getSharedPool } from "../src/lib/vectorStore";

const attemptCount = 20;
// Dias fictícios no passado, um por cenário, para não mexer no uso real.
const sameIpDate = "2000-01-01";
const differentIpsDate = "2000-01-02";
// Faixa reservada para documentação, que nenhum visitante usa.
const testIps = Array.from({ length: attemptCount }, (_, index) => `192.0.2.${index + 1}`);

type UploadOutcome = "allowed" | "ip" | "global";

async function deleteTestRows(): Promise<number> {
  const result = await getSharedPool().query(
    `DELETE FROM ${usageLimitsTableName} WHERE usage_date = ANY($1::date[]) AND ip_hash = ANY($2)`,
    [[sameIpDate, differentIpsDate], [...testIps.map(hashIp), globalUsageKey]],
  );
  return result.rowCount ?? 0;
}

async function readUploadCounts(usageDate: string): Promise<Map<string, number>> {
  const { rows } = await getSharedPool().query<{ ip_hash: string; upload_count: number }>(
    `SELECT ip_hash, upload_count FROM ${usageLimitsTableName} WHERE usage_date = $1`,
    [usageDate],
  );
  return new Map(rows.map((row) => [row.ip_hash, row.upload_count]));
}

function toOutcome(result: PromiseSettledResult<void>): UploadOutcome {
  if (result.status === "fulfilled") {
    return "allowed";
  }
  if (result.reason instanceof UsageLimitError) {
    return result.reason.blockedBy;
  }
  throw result.reason;
}

// Espera todas terminarem, mesmo com erro, para nenhuma gravar depois da limpeza.
async function reserveTogether(clientIps: string[], usageDate: string, limits: UsageLimits): Promise<UploadOutcome[]> {
  const now = new Date(`${usageDate}T20:00:00Z`);
  const results = await Promise.allSettled(
    clientIps.map((clientIp) => reserveUsage({ kind: "upload", clientIp, now, limits })),
  );
  return results.map(toOutcome);
}

function expectEqual(label: string, actual: number, expected: number): void {
  console.log(`  ${label}: ${actual}`);
  if (actual !== expected) {
    throw new Error(`${label}: expected ${expected}, got ${actual}`);
  }
}

function countOutcome(outcomes: UploadOutcome[], expected: UploadOutcome): number {
  return outcomes.filter((outcome) => outcome === expected).length;
}

async function checkSameIp(): Promise<void> {
  console.log(`${attemptCount} simultaneous uploads from the same IP (IP limit 2):`);
  const limits: UsageLimits = { upload: { ip: 2, global: 10 }, question: { ip: 10, global: 50 } };
  const outcomes = await reserveTogether(Array<string>(attemptCount).fill(testIps[0]), sameIpDate, limits);
  const counts = await readUploadCounts(sameIpDate);

  expectEqual("allowed", countOutcome(outcomes, "allowed"), 2);
  expectEqual("blocked by IP limit", countOutcome(outcomes, "ip"), attemptCount - 2);
  expectEqual("IP counter", counts.get(hashIp(testIps[0])) ?? 0, 2);
  expectEqual("global counter", counts.get(globalUsageKey) ?? 0, 2);
}

async function checkDifferentIps(): Promise<void> {
  console.log(`${attemptCount} simultaneous uploads from different IPs (global limit 5):`);
  const limits: UsageLimits = { upload: { ip: 100, global: 5 }, question: { ip: 10, global: 50 } };
  const outcomes = await reserveTogether(testIps, differentIpsDate, limits);
  const counts = await readUploadCounts(differentIpsDate);
  const sumCounters = (ips: string[]) => ips.reduce((total, ip) => total + (counts.get(hashIp(ip)) ?? 0), 0);

  expectEqual("allowed", countOutcome(outcomes, "allowed"), 5);
  expectEqual("blocked by global limit", countOutcome(outcomes, "global"), attemptCount - 5);
  expectEqual("global counter", counts.get(globalUsageKey) ?? 0, 5);
  expectEqual("sum of allowed IP counters", sumCounters(testIps.filter((_, index) => outcomes[index] === "allowed")), 5);
  expectEqual("sum of blocked IP counters", sumCounters(testIps.filter((_, index) => outcomes[index] !== "allowed")), 0);
}

async function main() {
  try {
    // Remove sobras de uma execução interrompida.
    await deleteTestRows();
    await checkSameIp();
    await checkDifferentIps();
    console.log("OK: simultaneous uploads respect both limits.");
  } finally {
    try {
      console.log(`Cleanup: ${await deleteTestRows()} test row(s) deleted.`);
    } finally {
      await closeVectorStorePool();
    }
  }
}

main().catch((error: unknown) => {
  console.error("Test failed:", error instanceof Error ? error.message : "unknown error");
  process.exit(1);
});
