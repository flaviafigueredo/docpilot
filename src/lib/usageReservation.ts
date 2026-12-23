import type { PoolClient } from "pg";
import { hashIp } from "./ipHash";
import { getUsageDate } from "./usageDate";
import { readUsageLimits, type UsageKind, type UsageLimits, type UsageScope } from "./usageLimits";
import { getSharedPool } from "./vectorStore";

export const usageLimitsTableName = "usage_limits";
// Nunca coincide com um hash, que tem sempre 64 caracteres hexadecimais.
export const globalUsageKey = "global";

const countColumns: Record<UsageKind, string> = { upload: "upload_count", question: "question_count" };

// Recusa por limite atingido. É um erro, e não um retorno, para quem esquecer de tratar nunca liberar o uso.
export class UsageLimitError extends Error {
  constructor(public readonly blockedBy: UsageScope) {
    super(`Daily usage limit reached: ${blockedBy}`);
    this.name = "UsageLimitError";
  }
}

type UsageRequest = {
  kind: UsageKind;
  clientIp: string;
  now?: Date;
  limits?: UsageLimits;
};

// Um comando só confere e soma, para pedidos simultâneos não passarem do limite.
// Quando o contador já está no limite, o WHERE impede a soma e nenhuma linha volta.
function buildCountSql(kind: UsageKind): string {
  const column = countColumns[kind];
  return `
    INSERT INTO ${usageLimitsTableName} AS usage (ip_hash, usage_date, ${column})
    VALUES ($1, $2, 1)
    ON CONFLICT (ip_hash, usage_date) DO UPDATE SET ${column} = usage.${column} + 1
    WHERE usage.${column} < $3
    RETURNING ${column}
  `;
}

// O INSERT da primeira linha do dia não passa pelo WHERE, então o limite 0 (fechado) é conferido antes.
function assertNotClosed(limits: Record<UsageScope, number>): void {
  const closedScope = (["ip", "global"] as const).find((scope) => limits[scope] < 1);
  if (closedScope) {
    throw new UsageLimitError(closedScope);
  }
}

// Devolve qual limite recusou o uso, ou undefined quando ele foi contado.
// A ordem é sempre IP e depois geral: com ordens diferentes, duas transações poderiam travar uma à outra.
async function countUsage(
  client: PoolClient,
  kind: UsageKind,
  ipHash: string,
  usageDate: string,
  limits: UsageLimits,
): Promise<UsageScope | undefined> {
  const rows = [
    { scope: "ip", key: ipHash },
    { scope: "global", key: globalUsageKey },
  ] as const;

  await client.query("BEGIN");
  for (const { scope, key } of rows) {
    const { rowCount } = await client.query(buildCountSql(kind), [key, usageDate, limits[kind][scope]]);
    if (rowCount !== 1) {
      await client.query("ROLLBACK");
      return scope;
    }
  }
  await client.query("COMMIT");
  return undefined;
}

// O erro já chega pela consulta. Sem este ouvinte, a queda da conexão em uso derrubaria o servidor.
function ignoreConnectionError(): void {}

// Reserva um uso do dia, como await reserveUsage({ kind: "upload", clientIp: readClientIp(headers) }).
// Só termina sem erro quando o uso foi contado. Limite atingido lança UsageLimitError,
// e falha do banco ou falta da chave do hash lança o erro original.
export async function reserveUsage({
  kind,
  clientIp,
  now = new Date(),
  limits = readUsageLimits(),
}: UsageRequest): Promise<void> {
  const ipHash = hashIp(clientIp);
  assertNotClosed(limits[kind]);
  const usageDate = getUsageDate(now);
  const client = await getSharedPool().connect();
  client.on("error", ignoreConnectionError);
  let failed = true;
  let blockedBy: UsageScope | undefined;
  try {
    blockedBy = await countUsage(client, kind, ipHash, usageDate, limits);
    failed = false;
  } finally {
    // Depois de uma falha a conexão é descartada, e o banco desfaz a transação que ficou aberta.
    client.release(failed);
    client.removeListener("error", ignoreConnectionError);
  }
  if (blockedBy) {
    throw new UsageLimitError(blockedBy);
  }
}
