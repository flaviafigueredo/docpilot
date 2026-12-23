import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readConsoleText, silenceConsole } from "./consoleCapture";
import { hashIp } from "./ipHash";
import type { UsageKind, UsageLimits, UsageScope } from "./usageLimits";

// Banco simulado em memória, com transação: o ROLLBACK volta para a cópia feita no BEGIN.
let counters = new Map<string, number>();
let snapshot = new Map<string, number>();
const query = vi.fn();
const release = vi.fn();
const connect = vi.fn();
vi.mock("pg", () => {
  class Pool {
    connect = connect;
    on = () => {};
  }
  return { default: { Pool }, Pool };
});

const { reserveUsage, UsageLimitError } = await import("./usageReservation");

const clientIp = "203.0.113.7";
const now = new Date("2026-01-15T20:00:00Z");
const usageDate = "2026-01-15";

function counterKey(rowKey: string, column: string, date = usageDate): string {
  return `${rowKey}|${date}|${column}`;
}

function runCount(sql: string, [rowKey, date, limit]: [string, string, number]) {
  const column = /RETURNING (\w+)/.exec(sql)![1];
  const key = counterKey(rowKey, column, date);
  const current = counters.get(key) ?? 0;
  if (current >= limit) {
    return { rowCount: 0 };
  }
  counters.set(key, current + 1);
  return { rowCount: 1 };
}

async function runFakeSql(sql: string, params?: [string, string, number]) {
  if (sql === "BEGIN") {
    snapshot = new Map(counters);
  }
  if (sql === "ROLLBACK") {
    counters = new Map(snapshot);
  }
  return params ? runCount(sql, params) : { rowCount: null };
}

async function reserveTimes(kind: UsageKind, times: number, limits?: UsageLimits) {
  for (let index = 0; index < times; index += 1) {
    await reserveUsage({ kind, clientIp, now, limits });
  }
}

async function expectBlocked(reservation: Promise<void>, blockedBy: UsageScope) {
  const error = await reservation.catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(UsageLimitError);
  expect(error).toMatchObject({ name: "UsageLimitError", blockedBy });
}

beforeEach(() => {
  silenceConsole();
  counters = new Map();
  query.mockReset().mockImplementation(runFakeSql);
  release.mockReset();
  connect.mockReset().mockResolvedValue({ query, release, on: vi.fn(), removeListener: vi.fn() });
  vi.stubEnv("DATABASE_URL", "postgres://fake");
  vi.stubEnv("IP_HASH_SECRET", "fake-secret");
  ["UPLOAD_LIMIT_PER_IP", "UPLOAD_LIMIT_GLOBAL", "QUESTION_LIMIT_PER_IP", "QUESTION_LIMIT_GLOBAL"].forEach((name) =>
    vi.stubEnv(name, undefined),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it("não devolve nada quando o uso foi contado", async () => {
  expect(await reserveUsage({ kind: "upload", clientIp, now })).toBeUndefined();
  expect(counters.get(counterKey("global", "upload_count"))).toBe(1);
});

describe("limite por IP", () => {
  it.each([
    ["upload", 2],
    ["question", 10],
  ] as const)("em %s, aceita até o uso %i e recusa o seguinte", async (kind, limit) => {
    await reserveTimes(kind, limit);

    await expectBlocked(reserveUsage({ kind, clientIp, now }), "ip");
    expect(counters.get(counterKey("global", `${kind}_count`))).toBe(limit);
    expect(release).toHaveBeenCalledTimes(limit + 1);
    expect(release).toHaveBeenLastCalledWith(false);
  });

  it("volta a aceitar depois da virada do dia no Pacífico", async () => {
    const beforeMidnight = new Date("2026-07-15T06:59:59Z");
    const midnight = new Date("2026-07-15T07:00:00Z");
    await reserveUsage({ kind: "upload", clientIp, now: beforeMidnight });
    await reserveUsage({ kind: "upload", clientIp, now: beforeMidnight });

    await expectBlocked(reserveUsage({ kind: "upload", clientIp, now: beforeMidnight }), "ip");
    await expect(reserveUsage({ kind: "upload", clientIp, now: midnight })).resolves.toBeUndefined();
  });
});

it.each(["upload", "question"] as const)("com o geral cheio em %s, recusa e não soma no IP", async (kind) => {
  const limits: UsageLimits = { upload: { ip: 2, global: 10 }, question: { ip: 10, global: 50 } };
  const globalKey = counterKey("global", `${kind}_count`);
  counters.set(globalKey, limits[kind].global);

  await expectBlocked(reserveTimes(kind, 1, limits), "global");

  expect([...counters]).toEqual([[globalKey, limits[kind].global]]);
  expect(query.mock.calls.at(-1)).toEqual(["ROLLBACK"]);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
});

it.each([
  ["UPLOAD_LIMIT_PER_IP", "ip"],
  ["UPLOAD_LIMIT_GLOBAL", "global"],
] as const)("com %s em 0, recusa já o primeiro uso do dia", async (name, blockedBy) => {
  vi.stubEnv(name, "0");

  await expectBlocked(reserveUsage({ kind: "upload", clientIp, now }), blockedBy);
  expect(counters.size).toBe(0);
});

it("conta em um comando atômico, primeiro o IP e depois o geral, na mesma transação", async () => {
  await reserveTimes("upload", 1);

  const calls = query.mock.calls.map(([sql, params]) => [sql.replace(/\s+/g, " ").trim(), params]);
  const countSql =
    "INSERT INTO usage_limits AS usage (ip_hash, usage_date, upload_count) VALUES ($1, $2, 1) " +
    "ON CONFLICT (ip_hash, usage_date) DO UPDATE SET upload_count = usage.upload_count + 1 " +
    "WHERE usage.upload_count < $3 RETURNING upload_count";
  expect(calls).toEqual([
    ["BEGIN", undefined],
    [countSql, [hashIp(clientIp), usageDate, 2]],
    [countSql, ["global", usageDate, 10]],
    ["COMMIT", undefined],
  ]);
  expect(connect).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
});

it("nunca manda o IP puro para o banco nem para o console", async () => {
  await reserveTimes("upload", 2);
  const error = await reserveTimes("upload", 1).catch((reason: unknown) => reason);

  expect(JSON.stringify(query.mock.calls)).toContain(hashIp(clientIp));
  expect(JSON.stringify(query.mock.calls)).not.toContain(clientIp);
  expect(String(error)).toBe("UsageLimitError: Daily usage limit reached: ip");
  expect(readConsoleText()).toBe("");
});

describe("quando não dá para confirmar o uso", () => {
  const databaseError = Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });

  it("recusa se o banco está fora do ar", async () => {
    connect.mockRejectedValue(databaseError);

    await expect(reserveTimes("upload", 1)).rejects.toBe(databaseError);
  });

  it.each([1, 2, 3, 4])("recusa e descarta a conexão se o comando %i falha", async (failingCall) => {
    query.mockImplementation(async (sql, params) => {
      if (query.mock.calls.length === failingCall) {
        throw databaseError;
      }
      return runFakeSql(sql, params);
    });

    await expect(reserveTimes("upload", 1)).rejects.toBe(databaseError);
    expect(release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("recusa sem a chave do hash, antes de abrir a conexão", async () => {
    vi.stubEnv("IP_HASH_SECRET", "");

    await expect(reserveTimes("upload", 1)).rejects.toMatchObject({ code: "missingEnv:IP_HASH_SECRET" });
    expect(connect).not.toHaveBeenCalled();
  });
});
