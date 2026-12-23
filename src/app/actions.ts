"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { dailyLimitMessage, quotaExceededMessage } from "@/lib/chatLimits";
import { readClientIp } from "@/lib/clientIp";
import { buildDocumentChunks } from "@/lib/documentChunks";
import { extractPdfText } from "@/lib/extractPdfText";
import { createRequestId, describeError, logEvent, type EventFields } from "@/lib/logEvent";
import { InvalidPdfError, PdfPasswordError, PdfTooManyPagesError } from "@/lib/pdfErrors";
import {
  corruptedPdfMessage,
  fileTooLargeMessage,
  maxFileBytes,
  noTextMessage,
  notPdfMessage,
  passwordPdfMessage,
  tooMuchTextMessage,
  unexpectedErrorMessage,
} from "@/lib/pdfLimits";
import type { PdfReadResult } from "@/lib/extractPdfText";
import { isQuotaError } from "@/lib/quotaError";
import { cleanStaleData } from "@/lib/staleDataCleanup";
import { reserveUsage, UsageLimitError } from "@/lib/usageReservation";
import { addChunksBySession, deleteBySession, readEnv } from "@/lib/vectorStore";

export type UploadState = {
  status: "idle" | "success" | "error";
  message?: string;
  sessionId?: string;
  fileName?: string;
};

const pdfSignature = "%PDF-";

// Agenda a faxina para depois da resposta, para a pessoa não esperar por ela.
// O erro ao agendar para aqui: se chegasse ao catch do envio, apagaria a sessão que acabou de ser salva.
function scheduleCleanup(requestId: EventFields["requestId"], currentSessionId: string): void {
  try {
    after(() => cleanStaleData({ requestId, currentSessionId }));
  } catch (error) {
    logEvent("staleDataCleanupFailed", { requestId, ...describeError(error) });
  }
}

export async function uploadPdf(_previousState: UploadState, formData: FormData): Promise<UploadState> {
  const requestId = createRequestId();
  const startedAt = Date.now();
  const file = formData.get("file");

  // Todas as validações acontecem aqui no servidor, mesmo que a tela também confira.
  if (!(file instanceof File) || file.size === 0) {
    logEvent("uploadRejected", { requestId, reason: "notPdf" });
    return { status: "error", message: notPdfMessage };
  }
  if (file.size > maxFileBytes) {
    logEvent("uploadRejected", { requestId, reason: "fileTooLarge" });
    return { status: "error", message: fileTooLargeMessage };
  }

  // Guardado fora do try para a limpeza no catch saber qual sessão apagar.
  let sessionId: string | undefined;

  try {
    const data = new Uint8Array(await file.arrayBuffer());

    // Confere o início do arquivo, porque o tipo informado pelo navegador pode ser falso.
    if (new TextDecoder().decode(data.slice(0, pdfSignature.length)) !== pdfSignature) {
      logEvent("uploadRejected", { requestId, reason: "notPdf" });
      return { status: "error", message: notPdfMessage };
    }

    // Só os erros que indicam problema do arquivo viram mensagem específica.
    // Qualquer outro erro sobe para o catch de fora e vira a mensagem genérica.
    let readResult: PdfReadResult;
    try {
      readResult = await extractPdfText(data);
    } catch (error) {
      if (error instanceof PdfPasswordError) {
        logEvent("uploadRejected", { requestId, reason: "passwordProtected" });
        return { status: "error", message: passwordPdfMessage };
      }
      if (error instanceof PdfTooManyPagesError) {
        logEvent("uploadRejected", { requestId, reason: "tooManyPages" });
        return { status: "error", message: fileTooLargeMessage };
      }
      if (error instanceof InvalidPdfError) {
        logEvent("uploadRejected", { requestId, reason: "corruptedPdf" });
        return { status: "error", message: corruptedPdfMessage };
      }
      throw error;
    }

    const chunks = buildDocumentChunks(readResult.pages);
    if (!chunks) {
      logEvent("uploadRejected", { requestId, reason: "tooMuchText", pageCount: readResult.pages.length });
      return { status: "error", message: tooMuchTextMessage };
    }
    if (chunks.length === 0) {
      logEvent("uploadRejected", { requestId, reason: "noText", pageCount: readResult.pages.length });
      return { status: "error", message: noTextMessage };
    }

    // Vem antes da reserva, para um erro de configuração não gastar o limite.
    readEnv("GEMINI_API_KEY");

    // Vem depois das validações, para um arquivo recusado não gastar o limite, e antes do Gemini e do banco.
    // Qualquer erro aqui cai no catch, então o envio nunca segue sem o uso contado.
    await reserveUsage({ kind: "upload", clientIp: readClientIp(await headers()) });

    const newSessionId = crypto.randomUUID();
    sessionId = newSessionId;
    await addChunksBySession(newSessionId, chunks);

    logEvent("uploadSucceeded", {
      requestId,
      durationMs: Date.now() - startedAt,
      pageCount: readResult.pages.length,
      chunkCount: chunks.length,
    });
    scheduleCleanup(requestId, newSessionId);
    return { status: "success", sessionId, fileName: file.name };
  } catch (error) {
    if (error instanceof UsageLimitError) {
      logEvent("limitReached", { requestId, kind: "upload", blockedBy: error.blockedBy });
      return { status: "error", message: dailyLimitMessage };
    }
    logEvent("uploadFailed", { requestId, durationMs: Date.now() - startedAt, ...describeError(error) });
    // O INSERT grava tudo ou nada, mas a resposta do banco pode se perder depois de ele gravar.
    // Como a pessoa vê um erro nesse caso, apaga a sessão para não deixar trechos órfãos.
    if (sessionId) {
      try {
        await deleteBySession(sessionId);
      } catch (cleanupError) {
        logEvent("uploadCleanupFailed", { requestId, ...describeError(cleanupError) });
      }
    }
    return { status: "error", message: isQuotaError(error) ? quotaExceededMessage : unexpectedErrorMessage };
  }
}
