import { Document } from "@langchain/core/documents";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// O vectorStore e o modelo de chat são simulados: nenhum teste chama o Gemini nem o banco.
const searchBySession = vi.fn();
const deleteBySession = vi.fn();
vi.mock("@/lib/vectorStore", () => ({ searchBySession, deleteBySession }));

const invoke = vi.fn();
vi.mock("@/lib/chatModel", () => ({ createChatModel: () => ({ invoke }) }));

const { askQuestion, resetSession } = await import("./chatActions");

const sessionId = "123e4567-e89b-12d3-a456-426614174000";
const chunks = [new Document({ pageContent: "O prazo é de 10 dias.", metadata: { page_number: 2 } })];
const consoleError = vi.spyOn(console, "error");

beforeEach(() => {
  searchBySession.mockReset().mockResolvedValue(chunks);
  deleteBySession.mockReset();
  invoke.mockReset().mockResolvedValue({ text: "O prazo é de 10 dias." });
  consoleError.mockReset().mockImplementation(() => {});
});

afterEach(() => {
  // A pergunta e o texto do documento nunca podem aparecer no log.
  const logged = JSON.stringify(consoleError.mock.calls);
  expect(logged).not.toContain("Qual o prazo?");
  expect(logged).not.toContain("10 dias");
});

describe("askQuestion: validação", () => {
  it.each(["", "   \n "])("recusa pergunta vazia (%j)", async (question) => {
    const result = await askQuestion(sessionId, question);

    expect(result).toEqual({ status: "error", message: "Escreva uma pergunta." });
    expect(searchBySession).not.toHaveBeenCalled();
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

  it("responde que não encontrou sem chamar o chat quando não há trechos", async () => {
    searchBySession.mockResolvedValue([]);

    const result = await askQuestion(sessionId, "Qual o prazo?");

    expect(result).toEqual({ status: "success", answer: "Não encontrei essa informação no documento.", citations: [] });
    expect(invoke).not.toHaveBeenCalled();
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

  it("usa a mensagem genérica e registra só a mensagem do erro", async () => {
    invoke.mockRejectedValue(Object.assign(new Error("server exploded"), { status: 500, detail: "10 dias" }));

    expect(await askQuestion(sessionId, "Qual o prazo?")).toEqual(genericResult);
    expect(consoleError).toHaveBeenCalledWith("askQuestion failed", "server exploded");
  });

  it("trata resposta vazia do modelo como erro", async () => {
    invoke.mockResolvedValue({ text: "  " });

    expect(await askQuestion(sessionId, "Qual o prazo?")).toEqual(genericResult);
  });
});

describe("resetSession", () => {
  it("apaga só a sessão informada", async () => {
    expect(await resetSession(sessionId)).toEqual({ status: "success" });
    expect(deleteBySession).toHaveBeenCalledWith(sessionId);
  });

  it("recusa sessionId inválido", async () => {
    expect(await resetSession("abc")).toEqual({ status: "error" });
    expect(deleteBySession).not.toHaveBeenCalled();
  });

  it("devolve erro quando a exclusão falha", async () => {
    deleteBySession.mockRejectedValue(new Error("connection refused"));

    expect(await resetSession(sessionId)).toEqual({ status: "error" });
  });
});
