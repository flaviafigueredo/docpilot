import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { anyRequestId, readConsoleText, readLoggedEvents, silenceConsole } from "./consoleCapture";
import { createRequestId } from "./logEvent";

// O banco é simulado: os testes conferem os comandos enviados, sem apagar nada de verdade.
const query = vi.fn();
vi.mock("pg", () => {
  class Pool {
    query = query;
    on = () => {};
  }
  return { default: { Pool }, Pool };
});

const { cleanStaleData } = await import("./staleDataCleanup");

const currentSessionId = "123e4567-e89b-12d3-a456-426614174000";
// Já é dia 15 em UTC, mas ainda é dia 14 no Pacífico.
const now = new Date("2026-01-15T07:59:59Z");

function runCleanup() {
  return cleanStaleData({ requestId: createRequestId(), currentSessionId, now });
}

beforeEach(() => {
  silenceConsole();
  vi.stubEnv("DATABASE_URL", "postgres://fake");
  query.mockReset().mockResolvedValue({ rowCount: 0 });
});

afterEach(() => {
  vi.unstubAllEnvs();
  expect(readConsoleText()).not.toContain(currentSessionId);
});

it("apaga só o que passou do limite, menos a sessão atual, com prazo de 5 segundos", async () => {
  await runCleanup();

  expect(query.mock.calls).toEqual([
    [
      {
        text: "DELETE FROM chunks WHERE created_at < now() - $1::interval AND session_id <> $2",
        values: ["24 hours", currentSessionId],
        query_timeout: 5_000,
      },
    ],
    [
      {
        text: "DELETE FROM usage_limits WHERE usage_date < $1::date - $2::integer",
        values: ["2026-01-14", 7],
        query_timeout: 5_000,
      },
    ],
  ]);
});

it("registra só a quantidade de trechos apagados", async () => {
  query.mockResolvedValueOnce({ rowCount: 12 }).mockResolvedValueOnce({ rowCount: 3 });

  await runCleanup();

  expect(readLoggedEvents()).toEqual([{ event: "staleDataDeleted", requestId: anyRequestId, chunkCount: 12 }]);
});

it.each([1, 2])("não lança erro e registra só nome e código se o DELETE %i falha", async (failingCall) => {
  query.mockImplementation(async () => {
    if (query.mock.calls.length === failingCall) {
      throw Object.assign(new Error(`failed for ${currentSessionId}`), { code: "ECONNREFUSED" });
    }
    return { rowCount: 1 };
  });

  await expect(runCleanup()).resolves.toBeUndefined();

  expect(readLoggedEvents()).toEqual([
    { event: "staleDataCleanupFailed", requestId: anyRequestId, errorName: "Error", errorCode: "ECONNREFUSED" },
  ]);
});
