import type { UsageKind, UsageScope } from "./usageLimits";

type EventName =
  | "uploadSucceeded"
  | "uploadRejected"
  | "uploadFailed"
  | "uploadCleanupFailed"
  | "questionAnswered"
  | "questionRejected"
  | "questionFailed"
  | "limitReached"
  | "sessionReset"
  | "sessionResetFailed"
  | "staleDataDeleted"
  | "staleDataCleanupFailed"
  | "databasePoolFailed";

type RejectionReason =
  | "notPdf"
  | "fileTooLarge"
  | "tooManyPages"
  | "passwordProtected"
  | "corruptedPdf"
  | "noText"
  | "tooMuchText"
  | "invalidSession"
  | "expiredSession"
  | "emptyQuestion"
  | "questionTooLong";

// O valor fica em campo privado, então só createRequestId produz um id aceito no log.
// Um session_id também é um UUID, por isso conferir só o formato não bastaria.
class RequestId {
  readonly #uuid = crypto.randomUUID();

  toJSON(): string {
    return this.#uuid;
  }
}

// Cria o id que liga os eventos de uma mesma requisição.
export function createRequestId(): RequestId {
  return new RequestId();
}

// Tipos marcados: um texto comum não é aceito, só o que passou pela validação.
declare const validated: unique symbol;
type ErrorName = string & { readonly [validated]: "errorName" };
type ErrorCode = string & { readonly [validated]: "errorCode" };

export type EventFields = {
  requestId: RequestId;
  durationMs?: number;
  pageCount?: number;
  chunkCount?: number;
  reason?: RejectionReason;
  kind?: UsageKind;
  blockedBy?: UsageScope;
  errorName?: ErrorName;
  errorCode?: ErrorCode;
};

const failureEvents = new Set<EventName>([
  "uploadFailed",
  "uploadCleanupFailed",
  "questionFailed",
  "sessionResetFailed",
  "staleDataCleanupFailed",
  "databasePoolFailed",
]);

const invalidValue = "invalid";
const maxIdentifierLength = 40;

// Aceita nomes que terminam em Error ou Exception, como "TypeError". O do banco é só "error".
const errorNamePattern = /^(?:unknown|[A-Za-z0-9]*(?:[Ee]rror|Exception))$/;

// Só formatos conhecidos, porque uma palavra solta poderia ser um segredo ou parte do documento.
const errorCodePatterns = [
  /^\d{1,3}$/, // status HTTP, como 429
  /^(?=.*\d)[0-9A-Z]{5}$/, // Postgres, como 23502
  /^(?:E[A-Z]+|[A-Z]+(?:_[A-Z]+)+)$/, // Node, como ECONNREFUSED e ERR_INVALID_URL
  /^(?:emptyAnswer|chatTimeout|invalidEmbedding|missingEnv:[A-Z][A-Z0-9_]*)$/, // códigos de codedError.ts
];

function matchesAny(value: unknown, patterns: RegExp[]): boolean {
  return (
    typeof value === "string" && value.length <= maxIdentifierLength && patterns.some((pattern) => pattern.test(value))
  );
}

function toErrorName(value: unknown): ErrorName {
  return (matchesAny(value, [errorNamePattern]) ? value : invalidValue) as ErrorName;
}

function toErrorCode(value: unknown): ErrorCode | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const text = typeof value === "number" ? String(value) : value;
  return (matchesAny(text, errorCodePatterns) ? text : invalidValue) as ErrorCode;
}

// Resume o erro em nome e código, como { errorName: "Error", errorCode: "429" }.
// A mensagem fica de fora porque a do banco ou da IA pode citar texto do documento.
export function describeError(error: unknown): Pick<EventFields, "errorName" | "errorCode"> {
  if (!(error instanceof Error)) {
    return { errorName: toErrorName("unknown") };
  }
  const { code, status } = error as Error & { code?: unknown; status?: unknown };
  const codes = [toErrorCode(code), toErrorCode(status)].filter((candidate) => candidate !== undefined);
  return {
    errorName: toErrorName(error.name),
    errorCode: codes.find((candidate) => candidate !== invalidValue) ?? codes[0],
  };
}

// Os campos são copiados um a um porque o TypeScript não barra campos extras vindos de um spread.
function buildLogLine(event: EventName, fields: EventFields): string {
  return JSON.stringify({
    event,
    requestId: fields.requestId instanceof RequestId ? fields.requestId : invalidValue,
    durationMs: fields.durationMs,
    pageCount: fields.pageCount,
    chunkCount: fields.chunkCount,
    reason: fields.reason,
    kind: fields.kind,
    blockedBy: fields.blockedBy,
    errorName: fields.errorName === undefined ? undefined : toErrorName(fields.errorName),
    errorCode: toErrorCode(fields.errorCode),
  });
}

// Escreve uma linha JSON só com metadados, como logEvent("uploadSucceeded", { requestId, pageCount: 3 }).
export function logEvent(event: EventName, fields: EventFields): void {
  try {
    const line = buildLogLine(event, fields);
    if (failureEvents.has(event)) {
      console.error(line);
      return;
    }
    console.log(line);
  } catch {
    // Uma falha no log não pode derrubar o upload, a pergunta nem a limpeza.
  }
}
