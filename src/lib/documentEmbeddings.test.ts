import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { embeddingTimeoutMs, embedTexts } from "./documentEmbeddings";
import { describeError } from "./logEvent";
import { isQuotaError } from "./quotaError";

// O fetch é simulado: o SDK roda de verdade, mas nenhuma chamada chega ao Gemini.
const fetchMock = vi.fn();
const firstVector = Array(768).fill(0.25);
const secondVector = Array(768).fill(0.75);

function mockVectors(...vectors: unknown[]): void {
  fetchMock.mockResolvedValue(Response.json({ embeddings: vectors.map((values) => ({ values })) }));
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("envia todos os textos em uma chamada e devolve os vetores na mesma ordem", async () => {
  mockVectors(firstVector, secondVector);

  expect(await embedTexts("fake-key", ["um", "dois"])).toEqual([firstVector, secondVector]);

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, options] = fetchMock.mock.calls[0];
  expect(String(url)).toContain("models/gemini-embedding-2:batchEmbedContents");
  expect(JSON.parse(options.body).requests).toEqual(
    ["um", "dois"].map((text) => ({
      model: "models/gemini-embedding-2",
      content: { role: "user", parts: [{ text }] },
      outputDimensionality: 768,
    })),
  );
});

it.each([
  ["vazio", [[]]],
  ["ausente", [undefined]],
  ["menor", [Array(767).fill(0.5)]],
  ["maior", [Array(3072).fill(0.5)]],
  ["com valor que não é número", [[...Array(767).fill(0.5), null]]],
  ["faltando na lista", []],
])("recusa vetor %s", async (_label, vectors) => {
  mockVectors(...vectors);

  await expect(embedTexts("fake-key", ["um"])).rejects.toMatchObject({ code: "invalidEmbedding" });
});

it.each([
  [429, true],
  [500, false],
])("deixa o erro %i chegar ao nosso código, sem tentar de novo", async (status, isQuota) => {
  fetchMock.mockResolvedValue(Response.json({ error: { message: "failed" } }, { status }));

  const error = await embedTexts("fake-key", ["um"]).catch((caught: unknown) => caught);

  expect(error).toMatchObject({ status });
  expect(isQuotaError(error)).toBe(isQuota);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("desiste quando o Gemini não responde no prazo, sem confundir com falta de cota", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(
    (_url, { signal }) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
  );

  const caught = embedTexts("fake-key", ["um"]).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(embeddingTimeoutMs);
  const error = await caught;

  expect(describeError(error).errorName).toBe("AbortError");
  expect(isQuotaError(error)).toBe(false);
});
