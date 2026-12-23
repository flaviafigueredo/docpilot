import { beforeEach, describe, expect, it } from "vitest";
import { CodedError } from "./codedError";
import { anyRequestId, breakConsole, readLoggedEvents, silenceConsole } from "./consoleCapture";
import { createRequestId, describeError, logEvent, type EventFields } from "./logEvent";

// Montada em pedaços para o GitHub não confundir a isca com uma chave real.
const fakeApiKey = ["AI", "za", "SyFAKEfake", "1234567890", "abcdefghijklmno"].join("");

beforeEach(silenceConsole);

describe("logEvent", () => {
  it("escreve uma linha JSON com os metadados", () => {
    logEvent("uploadSucceeded", { requestId: createRequestId(), durationMs: 12, pageCount: 2, chunkCount: 5 });

    expect(readLoggedEvents()).toEqual([
      { event: "uploadSucceeded", requestId: anyRequestId, durationMs: 12, pageCount: 2, chunkCount: 5 },
    ]);
    expect(console.log).toHaveBeenCalledTimes(1);
  });

  it.each(["uploadFailed", "staleDataCleanupFailed"] as const)("usa console.error nas falhas (%s)", (event) => {
    logEvent(event, { requestId: createRequestId() });

    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.log).not.toHaveBeenCalled();
  });

  it.each(["upload", "question"] as const)("registra o tipo de uso e qual limite o recusou (%s)", (kind) => {
    logEvent("limitReached", { requestId: createRequestId(), kind, blockedBy: "global" });

    expect(readLoggedEvents()).toEqual([{ event: "limitReached", requestId: anyRequestId, kind, blockedBy: "global" }]);
  });

  it("descarta campos que não estão na lista permitida", () => {
    const fields = { requestId: createRequestId(), question: "pergunta secreta", ip: "203.0.113.7", sessionId: "s1" };

    logEvent("questionAnswered", fields);

    expect(readLoggedEvents()).toEqual([{ event: "questionAnswered", requestId: anyRequestId }]);
  });

  it("troca por invalid o texto livre em requestId, errorName e errorCode", () => {
    const fields: unknown = {
      requestId: "123e4567-e89b-12d3-a456-426614174000",
      errorName: "trecho do documento",
      errorCode: "Qual o prazo?",
    };

    logEvent("questionFailed", fields as EventFields);

    expect(readLoggedEvents()).toEqual([
      { event: "questionFailed", requestId: "invalid", errorName: "invalid", errorCode: "invalid" },
    ]);
  });

  it("não compila com texto livre nos campos fechados", () => {
    const requestId = createRequestId();
    // @ts-expect-error requestId só aceita o valor de createRequestId.
    const freeRequestId: EventFields = { requestId: "texto livre" };
    // @ts-expect-error errorName só aceita o valor de describeError.
    const freeErrorName: EventFields = { requestId, errorName: "texto livre" };
    // @ts-expect-error errorCode só aceita o valor de describeError.
    const freeErrorCode: EventFields = { requestId, errorCode: "texto livre" };

    [freeRequestId, freeErrorName, freeErrorCode].forEach((fields) => logEvent("questionFailed", fields));

    expect(JSON.stringify(readLoggedEvents())).not.toContain("texto livre");
  });

  it("não compila com kind fora da lista", () => {
    // @ts-expect-error kind só aceita "upload" ou "question".
    const unknownKind: EventFields["kind"] = "download";

    expect(["upload", "question"]).not.toContain(unknownKind);
  });

  it("ignora a falha do console", () => {
    breakConsole();

    expect(() => logEvent("uploadSucceeded", { requestId: createRequestId() })).not.toThrow();
    expect(() => logEvent("uploadFailed", { requestId: createRequestId() })).not.toThrow();
  });
});

describe("describeError", () => {
  it("nunca devolve a mensagem do erro", () => {
    const error = new Error("texto secreto do documento");

    expect(describeError(error)).toEqual({ errorName: "Error", errorCode: undefined });
  });

  it.each([
    [Object.assign(new Error("x"), { status: 429 }), { errorName: "Error", errorCode: "429" }],
    [Object.assign(new Error("x"), { code: "23502" }), { errorName: "Error", errorCode: "23502" }],
    [Object.assign(new Error("x"), { code: "ECONNREFUSED" }), { errorName: "Error", errorCode: "ECONNREFUSED" }],
    [Object.assign(new Error("x"), { code: "ERR_INVALID_URL" }), { errorName: "Error", errorCode: "ERR_INVALID_URL" }],
    [Object.assign(new Error("x"), { code: "texto livre", status: 500 }), { errorName: "Error", errorCode: "500" }],
    [new CodedError("emptyAnswer", "x"), { errorName: "CodedError", errorCode: "emptyAnswer" }],
    [new TypeError("x"), { errorName: "TypeError", errorCode: undefined }],
    ["texto solto", { errorName: "unknown" }],
    [undefined, { errorName: "unknown" }],
  ])("resume o erro em nome e código (caso %#)", (error, expected) => {
    expect(describeError(error)).toEqual(expected);
  });

  it.each([
    "trecho do documento",
    "palavraSecreta",
    fakeApiKey,
    `missingEnv:${"A".repeat(40)}`,
    `${"A".repeat(40)}Error`,
  ])("troca por invalid o nome e o código fora do formato (%s)", (freeText) => {
    const error = Object.assign(new Error("x"), { name: freeText, code: freeText });

    expect(describeError(error)).toEqual({ errorName: "invalid", errorCode: "invalid" });
  });
});
