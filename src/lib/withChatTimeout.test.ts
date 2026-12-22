import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createChatModel } from "./chatModel";
import { withChatTimeout } from "./withChatTimeout";

// O fetch é simulado: o LangChain roda de verdade, mas nenhuma chamada chega ao Gemini.
const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("GEMINI_API_KEY", "fake-key");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("limpa o temporizador quando a resposta chega", async () => {
  const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

  expect(await withChatTimeout(Promise.resolve("resposta"), 1_000)).toBe("resposta");

  expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("limpa o temporizador e repassa o erro quando a chamada falha", async () => {
  const error = new Error("failed");

  await expect(withChatTimeout(Promise.reject(error), 1_000)).rejects.toBe(error);

  expect(vi.getTimerCount()).toBe(0);
});

it("não chama o Gemini de novo quando a chamada pendente falha depois do prazo", async () => {
  fetchMock.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    return Response.json({ error: { message: "failed" } }, { status: 503 });
  });

  const caught = withChatTimeout(createChatModel().invoke("Pergunta?"), 1_000).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await caught).toMatchObject({ code: "chatTimeout" });
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // Tempo de sobra para a falha chegar e para qualquer nova tentativa acontecer.
  await vi.advanceTimersByTimeAsync(120_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
