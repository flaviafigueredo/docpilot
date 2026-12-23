import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anyRequestId, breakConsole, readConsoleText, readLoggedEvents, silenceConsole } from "@/lib/consoleCapture";
import { CodedError } from "@/lib/codedError";
import { InvalidPdfError, PdfPasswordError, PdfTooManyPagesError } from "@/lib/pdfErrors";

// O envio e a limpeza são simulados: nenhum teste chama o Gemini nem o banco. O readEnv é o verdadeiro.
const addChunksBySession = vi.fn();
const deleteBySession = vi.fn();
vi.mock("@/lib/vectorStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vectorStore")>()),
  addChunksBySession,
  deleteBySession,
}));

const extractPdfText = vi.fn();
vi.mock("@/lib/extractPdfText", () => ({ extractPdfText }));

// A reserva é simulada, mas o UsageLimitError é o verdadeiro, porque a action o reconhece pela classe.
const reserveUsage = vi.fn();
vi.mock("@/lib/usageReservation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usageReservation")>()),
  reserveUsage,
}));

const cleanStaleData = vi.fn();
vi.mock("@/lib/staleDataCleanup", () => ({ cleanStaleData }));

// Guarda o que foi agendado para depois da resposta, para cada teste decidir quando rodar.
const after = vi.fn();
vi.mock("next/server", () => ({ after }));

const clientIp = "203.0.113.7";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": clientIp }) }));

const { UsageLimitError } = await import("@/lib/usageReservation");
const { uploadPdf } = await import("./actions");

const idle = { status: "idle" as const };
const maxBytes = 4 * 1024 * 1024;

function buildForm(bytes: Uint8Array): FormData {
  const form = new FormData();
  form.set("file", new File([bytes as BlobPart], "teste.pdf", { type: "application/pdf" }));
  return form;
}

// Bytes com o começo de um PDF e o tamanho pedido.
function pdfBytesWithSize(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode("%PDF-1.7"));
  return bytes;
}

const fakePdfBytes = new TextEncoder().encode("%PDF-1.7 conteudo ficticio");
const validPages = { pages: [{ pageNumber: 1, text: "Texto fictício de teste." }] };

// Cada página curta vira um trecho, então só o teto de trechos pode recusar.
function buildShortPages(count: number) {
  return Array.from({ length: count }, (_, index) => ({ pageNumber: index + 1, text: "Texto fictício." }));
}

describe("uploadPdf", () => {
  beforeEach(() => {
    addChunksBySession.mockReset();
    deleteBySession.mockReset();
    extractPdfText.mockReset();
    reserveUsage.mockReset();
    cleanStaleData.mockReset();
    after.mockReset();
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("GEMINI_API_KEY", "fake-key");
    silenceConsole();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    // O texto do PDF, o nome do arquivo, o IP e o session_id nunca podem aparecer no log.
    const logged = readConsoleText();
    expect(logged).not.toContain("Texto fictício");
    expect(logged).not.toContain("teste.pdf");
    expect(logged).not.toContain(clientIp);
    for (const [savedSessionId] of addChunksBySession.mock.calls) {
      expect(logged).not.toContain(savedSessionId);
    }
  });

  it("registra páginas, trechos e duração quando o envio dá certo", async () => {
    extractPdfText.mockResolvedValue(validPages);
    await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(readLoggedEvents()).toEqual([
      {
        event: "uploadSucceeded",
        requestId: anyRequestId,
        durationMs: expect.any(Number),
        pageCount: 1,
        chunkCount: 1,
      },
    ]);
  });

  it("agenda a faxina só depois de salvar, com a sessão nova protegida", async () => {
    extractPdfText.mockResolvedValue(validPages);
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(after).toHaveBeenCalledTimes(1);
    expect(after.mock.invocationCallOrder[0]).toBeGreaterThan(addChunksBySession.mock.invocationCallOrder[0]);
    expect(cleanStaleData).not.toHaveBeenCalled();

    await after.mock.calls[0][0]();
    expect(cleanStaleData.mock.calls).toEqual([
      [{ requestId: expect.anything(), currentSessionId: result.sessionId }],
    ]);
  });

  it("mantém o envio e a sessão quando o agendamento da faxina falha", async () => {
    extractPdfText.mockResolvedValue(validPages);
    after.mockImplementation(() => {
      throw new Error("after unavailable");
    });

    const result = await uploadPdf(idle, buildForm(fakePdfBytes));

    expect(result).toEqual({
      status: "success",
      sessionId: addChunksBySession.mock.calls[0][0],
      fileName: "teste.pdf",
    });
    expect(deleteBySession).not.toHaveBeenCalled();
    expect(readLoggedEvents()).toEqual([
      expect.objectContaining({ event: "uploadSucceeded" }),
      { event: "staleDataCleanupFailed", requestId: anyRequestId, errorName: "Error" },
    ]);
  });

  it.each([
    ["na validação", () => extractPdfText.mockRejectedValue(new InvalidPdfError())],
    ["pelo limite diário", () => reserveUsage.mockRejectedValue(new UsageLimitError("ip"))],
    ["por erro ao salvar", () => addChunksBySession.mockRejectedValue(new Error("connection refused"))],
  ])("não agenda a faxina quando o envio é recusado %s", async (_label, makeUploadFail) => {
    extractPdfText.mockResolvedValue(validPages);
    makeUploadFail();
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.status).toBe("error");
    expect(after).not.toHaveBeenCalled();
  });

  it.each([
    [new PdfPasswordError(), "passwordProtected"],
    [new PdfTooManyPagesError(21), "tooManyPages"],
    [new InvalidPdfError(), "corruptedPdf"],
  ])("registra o motivo da recusa na leitura (%s)", async (error, reason) => {
    extractPdfText.mockRejectedValue(error);
    await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(readLoggedEvents()).toEqual([{ event: "uploadRejected", requestId: anyRequestId, reason }]);
  });

  it.each([
    [pdfBytesWithSize(maxBytes + 1), "fileTooLarge"],
    [new Uint8Array(0), "notPdf"],
    [new TextEncoder().encode("texto qualquer"), "notPdf"],
  ])("registra o motivo da recusa antes da leitura (caso %#)", async (bytes, reason) => {
    await uploadPdf(idle, buildForm(bytes));
    expect(readLoggedEvents()).toEqual([{ event: "uploadRejected", requestId: anyRequestId, reason }]);
  });

  it("registra a recusa de PDF sem texto", async () => {
    extractPdfText.mockResolvedValue({ pages: [{ pageNumber: 1, text: " " }] });
    await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(readLoggedEvents()).toEqual([
      { event: "uploadRejected", requestId: anyRequestId, reason: "noText", pageCount: 1 },
    ]);
  });

  it("registra só nome e código quando o salvamento e a limpeza falham", async () => {
    extractPdfText.mockResolvedValue(validPages);
    addChunksBySession.mockRejectedValue(
      Object.assign(new Error("Failing row contains (Texto fictício de teste.)"), { code: "23502" }),
    );
    deleteBySession.mockRejectedValue(Object.assign(new Error("cleanup failed"), { code: "ECONNREFUSED" }));
    await uploadPdf(idle, buildForm(fakePdfBytes));
    const events = readLoggedEvents() as { requestId: string }[];
    expect(events).toEqual([
      {
        event: "uploadFailed",
        requestId: anyRequestId,
        durationMs: expect.any(Number),
        errorName: "Error",
        errorCode: "23502",
      },
      { event: "uploadCleanupFailed", requestId: anyRequestId, errorName: "Error", errorCode: "ECONNREFUSED" },
    ]);
    expect(events[0].requestId).toBe(events[1].requestId);
  });

  it("conclui o envio mesmo se o console falhar", async () => {
    breakConsole();
    extractPdfText.mockResolvedValue(validPages);
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.status).toBe("success");
    expect(deleteBySession).not.toHaveBeenCalled();
  });

  it("faz a limpeza mesmo se o console falhar", async () => {
    breakConsole();
    extractPdfText.mockResolvedValue(validPages);
    addChunksBySession.mockRejectedValue(new Error("connection refused"));
    deleteBySession.mockRejectedValue(new Error("cleanup failed"));
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.message).toBe("Algo deu errado. Tente novamente.");
    expect(deleteBySession).toHaveBeenCalledWith(addChunksBySession.mock.calls[0][0]);
  });

  it("aceita um arquivo com exatamente 4 MB", async () => {
    extractPdfText.mockResolvedValue(validPages);
    const result = await uploadPdf(idle, buildForm(pdfBytesWithSize(maxBytes)));
    expect(result.status).toBe("success");
  });

  it("recusa arquivo com 4 MB + 1 byte, sem ler o conteúdo", async () => {
    const result = await uploadPdf(idle, buildForm(pdfBytesWithSize(maxBytes + 1)));
    expect(result.status).toBe("error");
    expect(result.message).toBe("Envie um PDF de até 4 MB e 20 páginas.");
    expect(extractPdfText).not.toHaveBeenCalled();
  });

  it("recusa arquivo vazio", async () => {
    const result = await uploadPdf(idle, buildForm(new Uint8Array(0)));
    expect(result.message).toBe("Este arquivo não é um PDF. Envie um arquivo .pdf.");
    expect(extractPdfText).not.toHaveBeenCalled();
  });

  it("recusa quando o campo file não existe", async () => {
    const result = await uploadPdf(idle, new FormData());
    expect(result.message).toBe("Este arquivo não é um PDF. Envie um arquivo .pdf.");
    expect(extractPdfText).not.toHaveBeenCalled();
  });

  it("recusa quando o campo file é texto e não um arquivo", async () => {
    const form = new FormData();
    form.set("file", "%PDF-1.7 texto");
    const result = await uploadPdf(idle, form);
    expect(result.message).toBe("Este arquivo não é um PDF. Envie um arquivo .pdf.");
  });

  it("recusa arquivo que não é PDF, mesmo com o tipo application/pdf", async () => {
    const result = await uploadPdf(idle, buildForm(new TextEncoder().encode("texto qualquer")));
    expect(result.status).toBe("error");
    expect(result.message).toBe("Este arquivo não é um PDF. Envie um arquivo .pdf.");
    expect(extractPdfText).not.toHaveBeenCalled();
  });

  it("trata %PDF- seguido de lixo como PDF corrompido, sem mostrar o erro técnico", async () => {
    extractPdfText.mockRejectedValue(new InvalidPdfError({ cause: new Error("Invalid PDF structure at byte 42") }));
    const result = await uploadPdf(idle, buildForm(new TextEncoder().encode("%PDF-lixo lixo lixo")));
    expect(result.message).toBe("Não consegui ler este PDF. Ele pode estar corrompido. Tente outro arquivo.");
    expect(result.message).not.toContain("byte 42");
    expect(addChunksBySession).not.toHaveBeenCalled();
  });

  it("pede um PDF sem senha quando o arquivo é protegido", async () => {
    extractPdfText.mockRejectedValue(new PdfPasswordError());
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.message).toBe("Este PDF tem senha. Envie um PDF sem senha.");
    expect(addChunksBySession).not.toHaveBeenCalled();
  });

  it("usa a mensagem genérica para erro de leitura que não é do arquivo", async () => {
    extractPdfText.mockRejectedValue(new Error("worker failed to load"));
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.message).toBe("Algo deu errado. Tente novamente.");
    expect(result.message).not.toContain("worker");
    expect(deleteBySession).not.toHaveBeenCalled();
  });

  it("recusa PDF com mais de 20 páginas", async () => {
    extractPdfText.mockRejectedValue(new PdfTooManyPagesError(21));
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.message).toBe("Envie um PDF de até 4 MB e 20 páginas.");
    expect(addChunksBySession).not.toHaveBeenCalled();
  });

  it("mostra a mensagem do PRD quando o PDF não tem texto", async () => {
    extractPdfText.mockResolvedValue({
      pages: [
        { pageNumber: 1, text: "" },
        { pageNumber: 2, text: " " },
      ],
    });
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.message).toBe("Não consegui ler este PDF. Ele parece ser uma imagem.");
    expect(addChunksBySession).not.toHaveBeenCalled();
  });

  it("trata PDF só com caracteres nulos como PDF sem texto", async () => {
    extractPdfText.mockResolvedValue({ pages: [{ pageNumber: 1, text: "\0\0 \0" }] });
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.message).toBe("Não consegui ler este PDF. Ele parece ser uma imagem.");
    expect(addChunksBySession).not.toHaveBeenCalled();
  });

  it.each([
    ["60.001 caracteres", [{ pageNumber: 1, text: "a".repeat(60_001) }]],
    ["81 trechos", buildShortPages(81)],
  ])("recusa PDF com %s sem salvar nem gerar vetores", async (_label, pages) => {
    extractPdfText.mockResolvedValue({ pages });
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result).toEqual({
      status: "error",
      message: "Este PDF tem texto demais para o demo. Envie um menor.",
    });
    expect(addChunksBySession).not.toHaveBeenCalled();
    expect(readLoggedEvents()).toEqual([
      { event: "uploadRejected", requestId: anyRequestId, reason: "tooMuchText", pageCount: pages.length },
    ]);
  });

  it.each([
    ["60.000 caracteres", [{ pageNumber: 1, text: "a".repeat(60_000) }], 75],
    ["80 trechos", buildShortPages(80), 80],
  ])("aceita PDF com exatamente %s", async (_label, pages, chunkCount) => {
    extractPdfText.mockResolvedValue({ pages });
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.status).toBe("success");
    expect(addChunksBySession.mock.calls[0][1]).toHaveLength(chunkCount);
  });

  it("trata PDF só com espaços como PDF sem texto, mesmo acima de 60.000", async () => {
    extractPdfText.mockResolvedValue({ pages: [{ pageNumber: 1, text: " \n".repeat(40_000) }] });
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.message).toBe("Não consegui ler este PDF. Ele parece ser uma imagem.");
    expect(addChunksBySession).not.toHaveBeenCalled();
  });

  it("usa a mensagem genérica e apaga a sessão quando o salvamento falha", async () => {
    extractPdfText.mockResolvedValue(validPages);
    addChunksBySession.mockRejectedValue(new Error("connection refused"));
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.message).toBe("Algo deu errado. Tente novamente.");
    expect(result.message).not.toContain("connection");
    expect(deleteBySession).toHaveBeenCalledTimes(1);
    expect(deleteBySession).toHaveBeenCalledWith(addChunksBySession.mock.calls[0][0]);
  });

  it.each([
    [429, "O demo está sem cota no momento. Tente mais tarde."],
    [500, "Algo deu errado. Tente novamente."],
  ])("mostra a mensagem certa quando o Gemini devolve %i", async (status, message) => {
    extractPdfText.mockResolvedValue(validPages);
    addChunksBySession.mockRejectedValue(Object.assign(new Error("Texto fictício de teste."), { status }));
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result).toEqual({ status: "error", message });
    expect(readLoggedEvents()).toEqual([
      expect.objectContaining({ event: "uploadFailed", errorName: "Error", errorCode: String(status) }),
    ]);
  });

  it("mantém a mensagem genérica se a limpeza também falhar", async () => {
    extractPdfText.mockResolvedValue(validPages);
    addChunksBySession.mockRejectedValue(new Error("connection refused"));
    deleteBySession.mockRejectedValue(new Error("cleanup failed"));
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.message).toBe("Algo deu errado. Tente novamente.");
  });

  it("salva os chunks com um session_id UUID quando o PDF é válido", async () => {
    extractPdfText.mockResolvedValue(validPages);
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.status).toBe("success");
    expect(result.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(addChunksBySession).toHaveBeenCalledWith(result.sessionId, [
      { content: "Texto fictício de teste.", pageNumber: 1 },
    ]);
    expect(deleteBySession).not.toHaveBeenCalled();
  });

  it("reserva um uso de upload antes de gerar os vetores e salvar", async () => {
    extractPdfText.mockResolvedValue(validPages);
    await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(reserveUsage.mock.calls).toEqual([[{ kind: "upload", clientIp }]]);
    expect(reserveUsage.mock.invocationCallOrder[0]).toBeLessThan(addChunksBySession.mock.invocationCallOrder[0]);
  });

  it.each([
    ["os vetores falham com 429", Object.assign(new Error("quota"), { status: 429 })],
    ["os vetores falham com 500", Object.assign(new Error("server error"), { status: 500 })],
    ["o salvamento falha", Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" })],
  ])("reserva uma vez só quando %s", async (_label, error) => {
    extractPdfText.mockResolvedValue(validPages);
    addChunksBySession.mockRejectedValue(error);
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result.status).toBe("error");
    expect(addChunksBySession).toHaveBeenCalledTimes(1);
    expect(reserveUsage).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, ""])("não consome o limite sem a GEMINI_API_KEY (%j)", async (apiKey) => {
    vi.stubEnv("GEMINI_API_KEY", apiKey);
    extractPdfText.mockResolvedValue(validPages);
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result).toEqual({ status: "error", message: "Algo deu errado. Tente novamente." });
    expect(reserveUsage).not.toHaveBeenCalled();
    expect(addChunksBySession).not.toHaveBeenCalled();
    expect(readLoggedEvents()).toEqual([
      {
        event: "uploadFailed",
        requestId: anyRequestId,
        durationMs: expect.any(Number),
        errorName: "CodedError",
        errorCode: "missingEnv:GEMINI_API_KEY",
      },
    ]);
  });

  it.each(["ip", "global"] as const)("recusa o envio quando o limite é atingido (%s)", async (blockedBy) => {
    extractPdfText.mockResolvedValue(validPages);
    reserveUsage.mockRejectedValue(new UsageLimitError(blockedBy));
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result).toEqual({ status: "error", message: "O limite diário do demo foi atingido. Volte amanhã." });
    expect(addChunksBySession).not.toHaveBeenCalled();
    expect(deleteBySession).not.toHaveBeenCalled();
    expect(readLoggedEvents()).toEqual([{ event: "limitReached", requestId: anyRequestId, kind: "upload", blockedBy }]);
  });

  it.each([
    [Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" }), "Error", "ECONNREFUSED"],
    [new CodedError("missingEnv:IP_HASH_SECRET", "x"), "CodedError", "missingEnv:IP_HASH_SECRET"],
    [new CodedError("missingEnv:DATABASE_URL", "x"), "CodedError", "missingEnv:DATABASE_URL"],
  ])("recusa o envio quando a reserva falha (caso %#)", async (error, errorName, errorCode) => {
    extractPdfText.mockResolvedValue(validPages);
    reserveUsage.mockRejectedValue(error);
    const result = await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(result).toEqual({ status: "error", message: "Algo deu errado. Tente novamente." });
    expect(addChunksBySession).not.toHaveBeenCalled();
    expect(deleteBySession).not.toHaveBeenCalled();
    expect(readLoggedEvents()).toEqual([
      { event: "uploadFailed", requestId: anyRequestId, durationMs: expect.any(Number), errorName, errorCode },
    ]);
  });

  it.each([
    ["vazio", new Uint8Array(0)],
    ["acima de 4 MB", pdfBytesWithSize(maxBytes + 1)],
    ["que não é PDF", new TextEncoder().encode("texto qualquer")],
  ])("não consome o limite com arquivo %s", async (_label, bytes) => {
    await uploadPdf(idle, buildForm(bytes));
    expect(reserveUsage).not.toHaveBeenCalled();
  });

  it.each([new PdfPasswordError(), new PdfTooManyPagesError(21), new InvalidPdfError()])(
    "não consome o limite quando a leitura recusa o arquivo (%s)",
    async (error) => {
      extractPdfText.mockRejectedValue(error);
      await uploadPdf(idle, buildForm(fakePdfBytes));
      expect(reserveUsage).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["sem texto", [{ pageNumber: 1, text: " " }]],
    ["acima do teto de texto", [{ pageNumber: 1, text: "a".repeat(60_001) }]],
    ["acima do teto de trechos", buildShortPages(81)],
  ])("não consome o limite com PDF %s", async (_label, pages) => {
    extractPdfText.mockResolvedValue({ pages });
    await uploadPdf(idle, buildForm(fakePdfBytes));
    expect(reserveUsage).not.toHaveBeenCalled();
  });
});
