"use server";

import { buildPrompt } from "@/lib/buildPrompt";
import {
  emptyQuestionMessage,
  maxQuestionLength,
  notFoundMessage,
  questionTooLongMessage,
  quotaExceededMessage,
  searchResultCount,
} from "@/lib/chatLimits";
import { createChatModel } from "@/lib/chatModel";
import { buildCitations, type Citation } from "@/lib/citation";
import { unexpectedErrorMessage } from "@/lib/pdfLimits";
import { isValidSessionId } from "@/lib/sessionId";
import { deleteBySession, searchBySession } from "@/lib/vectorStore";

export type AskResult =
  | { status: "success"; answer: string; citations: Citation[] }
  | { status: "error"; message: string };

// Registra só a mensagem do erro: o objeto inteiro pode carregar texto do documento.
function logError(context: string, error: unknown): void {
  console.error(context, error instanceof Error ? error.message : "unknown error");
}

function isQuotaError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "status" in error && error.status === 429;
}

// O modelo pode devolver a frase de "não encontrado" com aspas ou sem o ponto final.
function isNotFound(answer: string): boolean {
  const normalize = (text: string) => text.replace(/["'“”.]/g, "").trim().toLowerCase();
  return normalize(answer) === normalize(notFoundMessage);
}

export async function askQuestion(sessionId: string, question: string): Promise<AskResult> {
  // Os argumentos chegam pela rede, então o tipo também é conferido.
  if (!isValidSessionId(sessionId)) {
    return { status: "error", message: unexpectedErrorMessage };
  }
  const trimmed = typeof question === "string" ? question.trim() : "";
  if (!trimmed) {
    return { status: "error", message: emptyQuestionMessage };
  }
  if (trimmed.length > maxQuestionLength) {
    return { status: "error", message: questionTooLongMessage };
  }

  try {
    const chunks = await searchBySession(sessionId, trimmed, searchResultCount);
    if (chunks.length === 0) {
      return { status: "success", answer: notFoundMessage, citations: [] };
    }

    const response = await createChatModel().invoke(buildPrompt(trimmed, chunks));
    const answer = response.text.trim();
    if (!answer) {
      throw new Error("Empty answer from the chat model");
    }
    if (isNotFound(answer)) {
      return { status: "success", answer: notFoundMessage, citations: [] };
    }

    return { status: "success", answer, citations: buildCitations(chunks) };
  } catch (error) {
    logError("askQuestion failed", error);
    return { status: "error", message: isQuotaError(error) ? quotaExceededMessage : unexpectedErrorMessage };
  }
}

export async function resetSession(sessionId: string): Promise<{ status: "success" | "error" }> {
  if (!isValidSessionId(sessionId)) {
    return { status: "error" };
  }
  try {
    await deleteBySession(sessionId);
    return { status: "success" };
  } catch (error) {
    logError("resetSession failed", error);
    return { status: "error" };
  }
}
