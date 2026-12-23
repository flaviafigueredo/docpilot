import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anyRequestId, readConsoleText, readLoggedEvents, silenceConsole } from "./consoleCapture";
import { embeddingTimeoutMs } from "./documentEmbeddings";
import { createRequestId, describeError, logEvent } from "./logEvent";

// O banco e o fetch são simulados: nenhum teste chama o Neon nem o Gemini de verdade.
const query = vi.fn();
const onPoolEvent = vi.fn();
const onPoolCreated = vi.fn();
vi.mock("pg", () => {
  class Pool {
    constructor(options: unknown) {
      onPoolCreated(options);
    }
    query = query;
    on = onPoolEvent;
    end = async () => {};
  }
  return { default: { Pool }, Pool };
});

const { addChunksBySession, closeVectorStorePool, createPool, deleteBySession, readEnv, searchBySession } =
  await import("./vectorStore");

const sessionId = "123e4567-e89b-12d3-a456-426614174000";
const firstVector = Array(768).fill(0.25);
const secondVector = Array(768).fill(0.75);
const fetchMock = vi.fn();

function mockVectors(...vectors: number[][]): void {
  fetchMock.mockResolvedValue(Response.json({ embeddings: vectors.map((values) => ({ values })) }));
}

function toVectorText(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

// Deixa o SQL em uma linha, para comparar o comando inteiro sem depender da indentação.
function normalizeSql(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

function readRequest(callIndex: number) {
  const [url, { body }] = fetchMock.mock.calls[callIndex];
  return { url: String(url), body: JSON.parse(body) };
}

beforeEach(() => {
  silenceConsole();
  query.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  onPoolEvent.mockReset();
  onPoolCreated.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("DATABASE_URL", "postgres://fake");
  vi.stubEnv("GEMINI_API_KEY", "fake-key");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each(["DATABASE_URL", "GEMINI_API_KEY"])("registra só missingEnv:%s quando a variável falta", (name) => {
  vi.stubEnv(name, "");
  try {
    readEnv(name);
  } catch (error) {
    logEvent("uploadFailed", { requestId: createRequestId(), ...describeError(error) });
  }

  expect(readLoggedEvents()).toEqual([
    { event: "uploadFailed", requestId: anyRequestId, errorName: "CodedError", errorCode: `missingEnv:${name}` },
  ]);
});

describe("addChunksBySession", () => {
  it("grava tudo em um único INSERT, com session_id, página, texto e vetor de cada trecho", async () => {
    mockVectors(firstVector, secondVector);

    await addChunksBySession(sessionId, [
      { content: "Texto da página 1", pageNumber: 1 },
      { content: "Texto da página 3", pageNumber: 3 },
    ]);

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(normalizeSql(sql)).toBe(
      "INSERT INTO chunks (content, embedding, metadata) " +
        "SELECT content, embedding::vector, jsonb_build_object('session_id', $1::text, 'page_number', page_number) " +
        "FROM unnest($2::text[], $3::text[], $4::integer[]) AS rows (content, embedding, page_number)",
    );
    expect(params).toEqual([
      sessionId,
      ["Texto da página 1", "Texto da página 3"],
      [toVectorText(firstVector), toVectorText(secondVector)],
      [1, 3],
    ]);
  });

  it("remove o caractere nulo antes de gerar o vetor e de gravar", async () => {
    mockVectors(firstVector);

    await addChunksBySession(sessionId, [{ content: "Te\0xto\0", pageNumber: 1 }]);

    expect(readRequest(0).body.requests[0].content.parts).toEqual([{ text: "Texto" }]);
    expect(query.mock.calls[0][1][1]).toEqual(["Texto"]);
  });

  it("não grava nada quando o Gemini falha", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: { message: "quota" } }, { status: 429 }));

    await expect(addChunksBySession(sessionId, [{ content: "Texto", pageNumber: 1 }])).rejects.toMatchObject({
      status: 429,
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("não escreve nada no console quando o banco falha", async () => {
    mockVectors(firstVector);
    const databaseError = Object.assign(new Error("Failing row contains (Texto secreto)"), { code: "23502" });
    query.mockRejectedValue(databaseError);

    await expect(addChunksBySession(sessionId, [{ content: "Texto secreto", pageNumber: 1 }])).rejects.toBe(
      databaseError,
    );
    expect(readConsoleText()).toBe("");
  });
});

describe("searchBySession", () => {
  it("busca só os trechos da sessão, com o vetor da pergunta", async () => {
    mockVectors(secondVector);
    const metadata = { session_id: sessionId, page_number: 2 };
    query.mockResolvedValue({ rows: [{ id: "1", content: "Texto", metadata, _distance: 0.1 }] });

    const documents = await searchBySession(sessionId, "Pergunta?", 3);

    expect(documents).toMatchObject([{ pageContent: "Texto", metadata }]);
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(normalizeSql(sql)).toContain("FROM chunks WHERE metadata->>'session_id' = $3 ORDER BY");
    expect(params).toEqual([toVectorText(secondVector), 3, sessionId]);
  });

  it("gera o vetor da pergunta com o mesmo modelo, dimensão e tipo de tarefa do upload", async () => {
    mockVectors(firstVector);
    await addChunksBySession(sessionId, [{ content: "Texto", pageNumber: 1 }]);
    mockVectors(secondVector);
    await searchBySession(sessionId, "Pergunta?", 3);

    const upload = readRequest(0);
    const search = readRequest(1);
    expect(upload.url).toContain("/models/gemini-embedding-2:batchEmbedContents");
    expect(search.url).toBe(upload.url);
    expect(upload.body.requests[0].outputDimensionality).toBe(768);
    expect(search.body.requests).toEqual([
      { ...upload.body.requests[0], content: { role: "user", parts: [{ text: "Pergunta?" }] } },
    ]);
  });

  it("desiste quando o vetor da pergunta não chega no prazo", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url, { signal }) =>
        new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    );

    const caught = searchBySession(sessionId, "Pergunta?", 3).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(embeddingTimeoutMs);

    expect(describeError(await caught).errorName).toBe("AbortError");
    expect(query).not.toHaveBeenCalled();
  });
});

it.each([
  [undefined, 15_000],
  [5_000, 5_000],
])("apaga só os trechos da sessão, no prazo pedido (%s) ou no padrão", async (timeoutMs, expectedTimeoutMs) => {
  query.mockResolvedValue({ rowCount: 3 });

  expect(await deleteBySession(sessionId, timeoutMs)).toBe(3);

  expect(query.mock.calls).toEqual([
    [{ text: "DELETE FROM chunks WHERE session_id = $1", values: [sessionId], query_timeout: expectedTimeoutMs }],
  ]);
});

it.each(["", "abc", `${sessionId}' OR 1=1`])("recusa sessionId inválido (%j) sem chamar nada", async (invalid) => {
  await expect(addChunksBySession(invalid, [{ content: "Texto", pageNumber: 1 }])).rejects.toThrow("sessionId");
  await expect(searchBySession(invalid, "Pergunta?", 3)).rejects.toThrow("sessionId");
  await expect(deleteBySession(invalid)).rejects.toThrow("sessionId");

  expect(fetchMock).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
});

it.each([429, 500])("deixa o erro %i da pergunta visível, sem tentar de novo", async (status) => {
  fetchMock.mockImplementation(async () => Response.json({ error: { message: "failed" } }, { status }));

  await expect(searchBySession(sessionId, "Pergunta?", 3)).rejects.toMatchObject({ status });

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(query).not.toHaveBeenCalled();
});

it("falha antes de chamar o Gemini quando a DATABASE_URL falta", async () => {
  // Fecha a conexão guardada pelos outros testes, para a variável ser lida de novo.
  await closeVectorStorePool();
  vi.stubEnv("DATABASE_URL", "");
  const missingUrl = { code: "missingEnv:DATABASE_URL" };

  await expect(addChunksBySession(sessionId, [{ content: "Texto", pageNumber: 1 }])).rejects.toMatchObject(missingUrl);
  await expect(searchBySession(sessionId, "Pergunta?", 3)).rejects.toMatchObject(missingUrl);

  expect(fetchMock).not.toHaveBeenCalled();
});

it("cria o pool com prazo para conectar e para cada consulta", () => {
  createPool();

  expect(onPoolCreated).toHaveBeenCalledWith({
    connectionString: "postgres://fake",
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
});

it("registra só nome e código quando uma conexão parada do pool cai", () => {
  createPool();
  const [eventName, listener] = onPoolEvent.mock.calls[0];
  expect(eventName).toBe("error");

  listener(Object.assign(new Error("terminating connection to secret-host"), { code: "57P01" }));

  expect(readLoggedEvents()).toEqual([
    { event: "databasePoolFailed", requestId: anyRequestId, errorName: "Error", errorCode: "57P01" },
  ]);
});
