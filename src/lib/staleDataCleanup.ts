import { describeError, logEvent, type EventFields } from "./logEvent";
import { getUsageDate } from "./usageDate";
import { usageLimitsTableName } from "./usageReservation";
import { buildTimedQuery, chunksTableName, getSharedPool } from "./vectorStore";

const chunkMaxAge = "24 hours";
const usageMaxAgeDays = 7;
const cleanupTimeoutMs = 5_000;

// A idade usa o relógio do banco, o mesmo que preencheu created_at.
const deleteStaleChunksSql = `DELETE FROM ${chunksTableName} WHERE created_at < now() - $1::interval AND session_id <> $2`;
const deleteStaleUsageSql = `DELETE FROM ${usageLimitsTableName} WHERE usage_date < $1::date - $2::integer`;

type CleanupRequest = {
  requestId: EventFields["requestId"];
  currentSessionId: string;
  now?: Date;
};

// Apaga trechos e contadores antigos, como await cleanStaleData({ requestId, currentSessionId: sessionId }).
// Nunca lança erro: a falha só vai para o log, porque o envio já deu certo.
export async function cleanStaleData({ requestId, currentSessionId, now = new Date() }: CleanupRequest): Promise<void> {
  try {
    const pool = getSharedPool();
    const { rowCount } = await pool.query(
      buildTimedQuery(deleteStaleChunksSql, [chunkMaxAge, currentSessionId], cleanupTimeoutMs),
    );
    await pool.query(buildTimedQuery(deleteStaleUsageSql, [getUsageDate(now), usageMaxAgeDays], cleanupTimeoutMs));
    logEvent("staleDataDeleted", { requestId, chunkCount: rowCount ?? 0 });
  } catch (error) {
    logEvent("staleDataCleanupFailed", { requestId, ...describeError(error) });
  }
}
