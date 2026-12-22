"use server";

import { Document } from "@langchain/core/documents";
import { splitIntoChunks } from "@/lib/chunking";
import { extractPdfText } from "@/lib/extractPdfText";
import { createRequestId, describeError, logEvent } from "@/lib/logEvent";
import { InvalidPdfError, PdfPasswordError, PdfTooManyPagesError } from "@/lib/pdfErrors";
import {
  corruptedPdfMessage,
  fileTooLargeMessage,
  maxFileBytes,
  noTextMessage,
  notPdfMessage,
  passwordPdfMessage,
  unexpectedErrorMessage,
} from "@/lib/pdfLimits";
import type { PdfReadResult } from "@/lib/extractPdfText";
import { addChunksBySession, deleteBySession } from "@/lib/vectorStore";

export type UploadState = {
  status: "idle" | "success" | "error";
  message?: string;
  sessionId?: string;
  fileName?: string;
};

const pdfSignature = "%PDF-";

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

    const chunks = splitIntoChunks(readResult.pages);
    if (chunks.length === 0) {
      logEvent("uploadRejected", { requestId, reason: "noText", pageCount: readResult.pages.length });
      return { status: "error", message: noTextMessage };
    }

    sessionId = crypto.randomUUID();
    await addChunksBySession(
      sessionId,
      chunks.map((chunk) => new Document({ pageContent: chunk.content, metadata: { page_number: chunk.pageNumber } })),
    );

    logEvent("uploadSucceeded", {
      requestId,
      durationMs: Date.now() - startedAt,
      pageCount: readResult.pages.length,
      chunkCount: chunks.length,
    });
    return { status: "success", sessionId, fileName: file.name };
  } catch (error) {
    logEvent("uploadFailed", { requestId, durationMs: Date.now() - startedAt, ...describeError(error) });
    // Se o salvamento falhou no meio, apaga o que já foi gravado para não deixar dados órfãos.
    if (sessionId) {
      try {
        await deleteBySession(sessionId);
      } catch (cleanupError) {
        logEvent("uploadCleanupFailed", { requestId, ...describeError(cleanupError) });
      }
    }
    return { status: "error", message: unexpectedErrorMessage };
  }
}
