"use server";

import { headers } from "next/headers";
import { buildPrompt } from "@/lib/buildPrompt";
import {
  chatTimeoutMs,
  dailyLimitMessage,
  emptyQuestionMessage,
  expiredSessionMessage,
  maxQuestionLength,
  notFoundMessage,
  questionTooLongMessage,
  quotaExceededMessage,
  resetTimeoutMs,
  searchResultCount,
} from "@/lib/chatLimits";
import { createChatModel } from "@/lib/chatModel";
import { buildCitations, type Citation } from "@/lib/citation";
import { cleanText } from "@/lib/cleanText";
import { readClientIp } from "@/lib/clientIp";
import { CodedError } from "@/lib/codedError";
import { createRequestId, describeError, logEvent } from "@/lib/logEvent";
import { unexpectedErrorMessage } from "@/lib/pdfLimits";
import { isQuotaError } from "@/lib/quotaError";
import { isValidSessionId } from "@/lib/sessionId";
import { reserveUsage, UsageLimitError } from "@/lib/usageReservation";
import { deleteBySession, readEnv, searchBySession } from "@/lib/vectorStore";
import { withChatTimeout } from "@/lib/withChatTimeout";

export type AskResult =
  | { status: "success"; answer: string; citations: Citation[] }
  | { status: "error"; message: string };

// O modelo pode devolver a frase de "não encontrado" com aspas ou sem o ponto final.
function isNotFound(answer: string): boolean {
  const normalize = (text: string) => text.replace(/["'“”.]/g, "").trim().toLowerCase();
  return normalize(answer) === normalize(notFoundMessage);
}

export async function askQuestion(sessionId: string, question: string): Promise<AskResult> {
  const requestId = createRequestId();
  const startedAt = Date.now();

  // Os argumentos chegam pela rede, então o tipo também é conferido.
  if (!isValidSessionId(sessionId)) {
    logEvent("questionRejected", { requestId, reason: "invalidSession" });
    return { status: "error", message: unexpectedErrorMessage };
  }
  const cleanQuestion = typeof question === "string" ? cleanText(question) : "";
  if (!cleanQuestion) {
    logEvent("questionRejected", { requestId, reason: "emptyQuestion" });
    return { status: "error", message: emptyQuestionMessage };
  }
  if (cleanQuestion.length > maxQuestionLength) {
    logEvent("questionRejected", { requestId, reason: "questionTooLong" });
    return { status: "error", message: questionTooLongMessage };
  }

  try {
    // Vem antes da reserva, para um erro de configuração não gastar o limite.
    readEnv("GEMINI_API_KEY");

    // Vem antes da busca, que já chama o Gemini para gerar o vetor da pergunta.
    // Qualquer erro aqui cai no catch, então a pergunta nunca segue sem o uso contado.
    await reserveUsage({ kind: "question", clientIp: readClientIp(await headers()) });

    const chunks = await searchBySession(sessionId, cleanQuestion, searchResultCount);
    // A busca não tem nota mínima, então zero trechos significa que a sessão foi apagada ou nunca existiu.
    if (chunks.length === 0) {
      logEvent("questionRejected", { requestId, reason: "expiredSession" });
      return { status: "error", message: expiredSessionMessage };
    }

    const prompt = buildPrompt(cleanQuestion, chunks);
    const response = await withChatTimeout(createChatModel().invoke(prompt), chatTimeoutMs);
    const answer = response.text.trim();
    if (!answer) {
      throw new CodedError("emptyAnswer", "Empty answer from the chat model");
    }
    logEvent("questionAnswered", { requestId, durationMs: Date.now() - startedAt, chunkCount: chunks.length });
    if (isNotFound(answer)) {
      return { status: "success", answer: notFoundMessage, citations: [] };
    }

    return { status: "success", answer, citations: buildCitations(chunks) };
  } catch (error) {
    if (error instanceof UsageLimitError) {
      logEvent("limitReached", { requestId, kind: "question", blockedBy: error.blockedBy });
      return { status: "error", message: dailyLimitMessage };
    }
    logEvent("questionFailed", { requestId, durationMs: Date.now() - startedAt, ...describeError(error) });
    return { status: "error", message: isQuotaError(error) ? quotaExceededMessage : unexpectedErrorMessage };
  }
}

export async function resetSession(sessionId: string): Promise<{ status: "success" | "error" }> {
  const requestId = createRequestId();
  if (!isValidSessionId(sessionId)) {
    return { status: "error" };
  }
  try {
    await deleteBySession(sessionId, resetTimeoutMs);
    logEvent("sessionReset", { requestId });
    return { status: "success" };
  } catch (error) {
    logEvent("sessionResetFailed", { requestId, ...describeError(error) });
    return { status: "error" };
  }
}
