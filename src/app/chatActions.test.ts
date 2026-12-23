import { Document } from "@langchain/core/documents";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodedError } from "@/lib/codedError";
import { anyRequestId, breakConsole, readConsoleText, readLoggedEvents, silenceConsole } from "@/lib/consoleCapture";

// A busca, a limpeza e o chat são simulados: nenhum teste chama o Gemini nem o banco. O readEnv é o verdadeiro.
const searchBySession = vi.fn();
const deleteBySession = vi.fn();
vi.mock("@/lib/vectorStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vectorStore")>()),
  searchBySession,
  deleteBySession,
}));

const invoke = vi.fn();
vi.mock("@/lib/chatModel", () => ({ createChatModel: () => ({ invoke }) }));

// A reserva é simulada, mas o UsageLimitError é o verdadeiro, porque a action o reconhece pela classe.
const reserveUsage = vi.fn();
vi.mock("@/lib/usageReservation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usageReservation")>()),
  reserveUsage,
}));

const clientIp = "203.0.113.7";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": clientIp }) }));

const { UsageLimitError } = await import("@/lib/usageReservation");
const { askQuestion, resetSession } = await import("./chatActions");

const sessionId = "123e4567-e89b-12d3-a456-426614174000";
const chunks = [new Document({ pageContent: "O prazo é de 10 dias.", metadata: { page_number: 2 } })];

beforeEach(() => {
  searchBySession.mockReset().mockResolvedValue(chunks);
  deleteBySession.mockReset();
  invoke.mockReset().mockResolvedValue({ text: "O prazo é de 10 dias." });
  reserveUsage.mockReset();
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("GEMINI_API_KEY", "fake-key");
  silenceConsole();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  // A pergunta, o texto do documento, o IP e o session_id nunca podem aparecer no log.
  const logged = readConsoleText();
  expect(logged).not.toContain(sessionId);
  expect(logged).not.toContain("Qual o prazo?");
  expect(logged).not.toContain("10 dias");
  expect(logged).not.toContain(clientIp);
});

describe("askQuestion: validação", () => {
  it.each(["", "   \n ", "\0\0", " \0\n\0 "])("recusa pergunta vazia (%j)", async (question) => {
    const result = await askQuestion(sessionId, question);

    expect(result).toEqual({ status: "error", message: "Escreva uma pergunta." });
    expect(searchBySession).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("recusa 301 caracteres", async () => {
    const result = await askQuestion(sessionId, "a".repeat(301));

    expect(result).toEqual({ status: "error", message: "A pergunta pode ter no máximo 300 caracteres." });
    expect(searchBySession).not.toHaveBeenCalled();
  });

  it("aceita exatamente 300 caracteres", async () => {
    const result = await askQuestion(sessionId, "a".repeat(300));

    expect(result.status).toBe("success");
  });

  it.each(["", "abc", `${sessionId}' OR 1=1`, undefined])("recusa sessionId inválido (%j)", async (invalid) => {
    const result = await askQuestion(invalid as string, "Qual o prazo?");

    expect(result).toEqual({ status: "error", message: "Algo deu errado. Tente novamente." });
    expect(searchBySession).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("askQuestion: resposta", () => {
  it("busca na sessão e devolve a resposta com a citação dos chunks", async () => {
    const result = await askQuestion(sessionId, "  Qual o prazo?  ");

    expect(searchBySession).toHaveBeenCalledWith(sessionId, "Qual o prazo?", 3);
    expect(result).toEqual({
      status: "success",
      answer: "O prazo é de 10 dias.",
      citations: [{ pageNumber: 2, excerpt: "O prazo é de 10 dias." }],
    });
  });

  it("limpa a pergunta como os trechos, na busca e no prompt", async () => {
    await askQuestion(sessionId, " Qual\r\n\n o\0   prazo?\n");

    expect(searchBySession).toHaveBeenCalledWith(sessionId, "Qual o prazo?", 3);
    expect(JSON.stringify(invoke.mock.calls[0][0])).toContain("Qual o prazo?");
  });

  it("ignora citação inventada pelo modelo", async () => {
    invoke.mockResolvedValue({ text: "São 10 dias (página 99)." });

    const result = await askQuestion(sessionId, "Qual o prazo?");

    expect(result.status === "success" && result.citations.map((citation) => citation.pageNumber)).toEqual([2]);
  });

  it.each(["Não encontrei essa informação no documento.", '"Não encontrei essa informação no documento"'])(
    "não mostra citação quando o modelo não encontra (%s)",
    async (text) => {
      invoke.mockResolvedValue({ text });

      const result = await askQuestion(sessionId, "Qual o prazo?");

      expect(result).toEqual({ status: "success", answer: "Não encontrei essa informação no documento.", citations: [] });
    },
  );

  it("avisa que o documento expirou, sem chamar o chat, quando a sessão não tem trechos", async () => {
    searchBySession.mockResolvedValue([]);

    const result = await askQuestion(sessionId, "Qual o prazo?");

    expect(result).toEqual({
      status: "error",
      message: "Este documento não está mais disponível. Envie o PDF novamente.",
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(readLoggedEvents()).toEqual([
      { event: "questionRejected", requestId: anyRequestId, reason: "expiredSession" },
    ]);
  });
});

describe("askQuestion: erros", () => {
  const quotaError = () => Object.assign(new Error("429 Too Many Requests"), { status: 429 });
  const quotaResult = { status: "error", message: "O demo está sem cota no momento. Tente mais tarde." };
  const genericResult = { status: "error", message: "Algo deu errado. Tente novamente." };

  it("usa a mensagem de cota quando o chat devolve 429", async () => {
    invoke.mockRejectedValue(quotaError());

    expect(await askQuestion(sessionId, "Qual o prazo?")).toEqual(quotaResult);
  });

  it("usa a mensagem de cota quando o embedding da busca devolve 429", async () => {
    searchBySession.mockRejectedValue(quotaError());

    expect(await askQuestion(sessionId, "Qual o prazo?")).toEqual(quotaResult);
  });

  it("usa a mensagem genérica e registra só o nome e o código do erro", async () => {
    invoke.mockRejectedValue(Object.assign(new Error("Qual o prazo?"), { status: 500, detail: "10 dias" }));

    expect(await askQuestion(sessionId, "Qual o prazo?")).toEqual(genericResult);
    expect(readLoggedEvents()).toEqual([
      {
        event: "questionFailed",
        requestId: anyRequestId,
        durationMs: expect.any(Number),
        errorName: "Error",
        errorCode: "500",
      },
    ]);
  });

  it("desiste do chat depois de 30 segundos, com a mensagem genérica", async () => {
    vi.useFakeTimers();
    invoke.mockReturnValue(new Promise(() => {}));
    const onSettled = vi.fn();

    const pending = askQuestion(sessionId, "Qual o prazo?").finally(onSettled);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(onSettled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(await pending).toEqual(genericResult);
    expect(readLoggedEvents()).toEqual([
      expect.objectContaining({ event: "questionFailed", errorName: "CodedError", errorCode: "chatTimeout" }),
    ]);
  });

  it("trata resposta vazia do modelo como erro", async () => {
    invoke.mockResolvedValue({ text: "  " });

    expect(await askQuestion(sessionId, "Qual o prazo?")).toEqual(genericResult);
    expect(readLoggedEvents()).toEqual([
      {
        event: "questionFailed",
        requestId: anyRequestId,
        durationMs: expect.any(Number),
        errorName: "CodedError",
        errorCode: "emptyAnswer",
      },
    ]);
  });
});

describe("askQuestion: limite diário", () => {
  it("reserva um uso de pergunta antes da busca e do chat", async () => {
    await askQuestion(sessionId, "Qual o prazo?");

    expect(reserveUsage.mock.calls).toEqual([[{ kind: "question", clientIp }]]);
    const [reserveOrder] = reserveUsage.mock.invocationCallOrder;
    expect(reserveOrder).toBeLessThan(searchBySession.mock.invocationCallOrder[0]);
    expect(reserveOrder).toBeLessThan(invoke.mock.invocationCallOrder[0]);
  });

  it.each([
    ["a busca falha com 429", searchBySession, Object.assign(new Error("quota"), { status: 429 })],
    ["a busca falha no banco", searchBySession, Object.assign(new Error("refused"), { code: "ECONNREFUSED" })],
    ["o chat falha com 429", invoke, Object.assign(new Error("quota"), { status: 429 })],
    ["o chat falha com 500", invoke, Object.assign(new Error("server error"), { status: 500 })],
  ])("reserva uma vez só quando %s", async (_label, failingCall, error) => {
    failingCall.mockRejectedValue(error);

    const result = await askQuestion(sessionId, "Qual o prazo?");

    expect(result.status).toBe("error");
    expect(failingCall).toHaveBeenCalledTimes(1);
    expect(reserveUsage).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, ""])("não consome o limite sem a GEMINI_API_KEY (%j)", async (apiKey) => {
    vi.stubEnv("GEMINI_API_KEY", apiKey);

    const result = await askQuestion(sessionId, "Qual o prazo?");

    expect(result).toEqual({ status: "error", message: "Algo deu errado. Tente novamente." });
    expect(reserveUsage).not.toHaveBeenCalled();
    expect(searchBySession).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(readLoggedEvents()).toEqual([
      {
        event: "questionFailed",
        requestId: anyRequestId,
        durationMs: expect.any(Number),
        errorName: "CodedError",
        errorCode: "missingEnv:GEMINI_API_KEY",
      },
    ]);
  });

  it.each(["ip", "global"] as const)("recusa a pergunta quando o limite é atingido (%s)", async (blockedBy) => {
    reserveUsage.mockRejectedValue(new UsageLimitError(blockedBy));

    const result = await askQuestion(sessionId, "Qual o prazo?");

    expect(result).toEqual({ status: "error", message: "O limite diário do demo foi atingido. Volte amanhã." });
    expect(searchBySession).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(readLoggedEvents()).toEqual([{ event: "limitReached", requestId: anyRequestId, kind: "question", blockedBy }]);
  });

  it.each([
    [Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" }), "Error", "ECONNREFUSED"],
    [new CodedError("missingEnv:IP_HASH_SECRET", "x"), "CodedError", "missingEnv:IP_HASH_SECRET"],
    [new CodedError("missingEnv:DATABASE_URL", "x"), "CodedError", "missingEnv:DATABASE_URL"],
  ])("recusa a pergunta quando a reserva falha (caso %#)", async (error, errorName, errorCode) => {
    reserveUsage.mockRejectedValue(error);

    const result = await askQuestion(sessionId, "Qual o prazo?");

    expect(result).toEqual({ status: "error", message: "Algo deu errado. Tente novamente." });
    expect(searchBySession).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(readLoggedEvents()).toEqual([
      { event: "questionFailed", requestId: anyRequestId, durationMs: expect.any(Number), errorName, errorCode },
    ]);
  });

  it.each([
    [sessionId, " \0\n "],
    [sessionId, "a".repeat(301)],
    ["abc", "Qual o prazo?"],
  ])("não consome o limite com pedido inválido (caso %#)", async (id, question) => {
    await askQuestion(id, question);

    expect(reserveUsage).not.toHaveBeenCalled();
  });
});

describe("askQuestion: log", () => {
  it("registra a quantidade de trechos da resposta", async () => {
    await askQuestion(sessionId, "Qual o prazo?");

    expect(readLoggedEvents()).toEqual([
      { event: "questionAnswered", requestId: anyRequestId, durationMs: expect.any(Number), chunkCount: 1 },
    ]);
  });

  it.each([
    ["abc", "Qual o prazo?", "invalidSession"],
    [sessionId, " ", "emptyQuestion"],
    [sessionId, "a".repeat(301), "questionTooLong"],
  ])("registra o motivo da recusa (caso %#)", async (id, question, reason) => {
    await askQuestion(id, question);

    expect(readLoggedEvents()).toEqual([{ event: "questionRejected", requestId: anyRequestId, reason }]);
  });
});

describe("console com falha", () => {
  beforeEach(breakConsole);

  it("ainda devolve a resposta", async () => {
    const result = await askQuestion(sessionId, "Qual o prazo?");

    expect(result).toEqual({
      status: "success",
      answer: "O prazo é de 10 dias.",
      citations: [{ pageNumber: 2, excerpt: "O prazo é de 10 dias." }],
    });
  });

  it("ainda devolve a mensagem de erro da pergunta", async () => {
    invoke.mockRejectedValue(new Error("server exploded"));

    const result = await askQuestion(sessionId, "Qual o prazo?");

    expect(result).toEqual({ status: "error", message: "Algo deu errado. Tente novamente." });
  });

  it("ainda apaga a sessão", async () => {
    expect(await resetSession(sessionId)).toEqual({ status: "success" });
    expect(deleteBySession).toHaveBeenCalledWith(sessionId, 5_000);
  });
});

describe("resetSession", () => {
  it("apaga só a sessão informada, com prazo de 5 segundos", async () => {
    expect(await resetSession(sessionId)).toEqual({ status: "success" });
    expect(deleteBySession).toHaveBeenCalledWith(sessionId, 5_000);
    expect(readLoggedEvents()).toEqual([{ event: "sessionReset", requestId: anyRequestId }]);
    expect(reserveUsage).not.toHaveBeenCalled();
  });

  it("recusa sessionId inválido", async () => {
    expect(await resetSession("abc")).toEqual({ status: "error" });
    expect(deleteBySession).not.toHaveBeenCalled();
  });

  it("devolve erro quando a exclusão falha", async () => {
    deleteBySession.mockRejectedValue(new Error("connection refused"));

    expect(await resetSession(sessionId)).toEqual({ status: "error" });
    expect(readLoggedEvents()).toEqual([{ event: "sessionResetFailed", requestId: anyRequestId, errorName: "Error" }]);
  });
});
