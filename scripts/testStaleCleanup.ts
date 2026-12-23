// ATENÇÃO: rode só na branch dev. A faxina apaga TODAS as linhas antigas do banco configurado em DATABASE_URL
// (trechos com mais de 24 horas e uso com mais de 7 dias), e não só as linhas de teste.
// Não rode junto com o db:test-limits: as linhas dele têm datas antigas e seriam apagadas no meio do teste.
import { embeddingDimensions } from "../src/lib/documentEmbeddings";
import { createRequestId } from "../src/lib/logEvent";
import { cleanStaleData } from "../src/lib/staleDataCleanup";
import { getUsageDate } from "../src/lib/usageDate";
import { usageLimitsTableName } from "../src/lib/usageReservation";
import { chunksTableName, closeVectorStorePool, getSharedPool } from "../src/lib/vectorStore";

// Não são UUIDs nem hashes, então nunca coincidem com uma sessão ou um visitante de verdade.
const recentSession = "test-stale-cleanup-recent";
const staleSession = "test-stale-cleanup-stale";
const currentSession = "test-stale-cleanup-current";
const testIpHash = "test-stale-cleanup";

// A sessão atual também é antiga, para provar que só a proteção pelo id a mantém.
const chunkAges = [
  { sessionId: recentSession, age: "23 hours 50 minutes" },
  { sessionId: staleSession, age: "24 hours 10 minutes" },
  { sessionId: currentSession, age: "24 hours 10 minutes" },
];
const usageAgesInDays = [6, 7, 8];

async function deleteTestRows(): Promise<number> {
  const pool = getSharedPool();
  const chunks = await pool.query(`DELETE FROM ${chunksTableName} WHERE session_id = ANY($1)`, [
    chunkAges.map(({ sessionId }) => sessionId),
  ]);
  const usage = await pool.query(`DELETE FROM ${usageLimitsTableName} WHERE ip_hash = $1`, [testIpHash]);
  return (chunks.rowCount ?? 0) + (usage.rowCount ?? 0);
}

async function insertTestRows(now: Date): Promise<void> {
  for (const { sessionId, age } of chunkAges) {
    await getSharedPool().query(
      `INSERT INTO ${chunksTableName} (content, embedding, metadata, created_at)
       VALUES ('Fictional text', array_fill(0::real, ARRAY[$1::integer])::vector,
         jsonb_build_object('session_id', $2::text, 'page_number', 1), now() - $3::interval)`,
      [embeddingDimensions, sessionId, age],
    );
  }
  for (const age of usageAgesInDays) {
    await getSharedPool().query(
      `INSERT INTO ${usageLimitsTableName} (ip_hash, usage_date) VALUES ($1, $2::date - $3::integer)`,
      [testIpHash, getUsageDate(now), age],
    );
  }
}

async function readRemainingSessions(): Promise<string[]> {
  const { rows } = await getSharedPool().query<{ session_id: string }>(
    `SELECT session_id FROM ${chunksTableName} WHERE session_id = ANY($1)`,
    [chunkAges.map(({ sessionId }) => sessionId)],
  );
  return rows.map((row) => row.session_id);
}

async function readRemainingUsageAges(now: Date): Promise<number[]> {
  const { rows } = await getSharedPool().query<{ age: number }>(
    `SELECT $2::date - usage_date AS age FROM ${usageLimitsTableName} WHERE ip_hash = $1`,
    [testIpHash, getUsageDate(now)],
  );
  return rows.map((row) => row.age);
}

function expectSameItems(label: string, actual: (string | number)[], expected: (string | number)[]): void {
  const [actualText, expectedText] = [actual, expected].map((items) => [...items].sort().join(", "));
  console.log(`  ${label}: ${actualText}`);
  if (actualText !== expectedText) {
    throw new Error(`${label}: expected ${expectedText}, got ${actualText}`);
  }
}

async function checkCleanup(): Promise<void> {
  // O mesmo instante em todos os passos, para a virada do dia não mudar o corte no meio do teste.
  const now = new Date();
  await insertTestRows(now);

  console.log("Before cleanup:");
  expectSameItems("sessions", await readRemainingSessions(), [recentSession, staleSession, currentSession]);
  expectSameItems("usage ages in days", await readRemainingUsageAges(now), usageAgesInDays);

  await cleanStaleData({ requestId: createRequestId(), currentSessionId: currentSession, now });

  console.log("After cleanup:");
  expectSameItems("sessions", await readRemainingSessions(), [recentSession, currentSession]);
  expectSameItems("usage ages in days", await readRemainingUsageAges(now), [6, 7]);
}

async function main() {
  try {
    // Remove sobras de uma execução interrompida.
    await deleteTestRows();
    await checkCleanup();
    console.log("OK: only rows older than the cutoffs were deleted.");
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
