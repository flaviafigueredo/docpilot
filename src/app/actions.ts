"use server";

import { Document } from "@langchain/core/documents";
import { splitIntoChunks } from "@/lib/chunking";
import { extractPdfText } from "@/lib/extractPdfText";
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
  // Só preenchido em desenvolvimento, para conferir como o texto foi dividido.
  debugChunks?: { pageNumber: number; preview: string }[];
};

const pdfSignature = "%PDF-";

export async function uploadPdf(_previousState: UploadState, formData: FormData): Promise<UploadState> {
  const file = formData.get("file");

  // Todas as validações acontecem aqui no servidor, mesmo que a tela também confira.
  if (!(file instanceof File) || file.size === 0) {
    return { status: "error", message: notPdfMessage };
  }
  if (file.size > maxFileBytes) {
    return { status: "error", message: fileTooLargeMessage };
  }

  // Guardado fora do try para a limpeza no catch saber qual sessão apagar.
  let sessionId: string | undefined;

  try {
    const data = new Uint8Array(await file.arrayBuffer());

    // Confere o início do arquivo, porque o tipo informado pelo navegador pode ser falso.
    if (new TextDecoder().decode(data.slice(0, pdfSignature.length)) !== pdfSignature) {
      return { status: "error", message: notPdfMessage };
    }

    // Só os erros que indicam problema do arquivo viram mensagem específica.
    // Qualquer outro erro sobe para o catch de fora e vira a mensagem genérica.
    let readResult: PdfReadResult;
    try {
      readResult = await extractPdfText(data);
    } catch (error) {
      if (error instanceof PdfPasswordError) {
        return { status: "error", message: passwordPdfMessage };
      }
      if (error instanceof PdfTooManyPagesError) {
        return { status: "error", message: fileTooLargeMessage };
      }
      if (error instanceof InvalidPdfError) {
        console.error("extractPdfText failed", error);
        return { status: "error", message: corruptedPdfMessage };
      }
      throw error;
    }

    const chunks = splitIntoChunks(readResult.pages);
    if (chunks.length === 0) {
      return { status: "error", message: noTextMessage };
    }

    sessionId = crypto.randomUUID();
    await addChunksBySession(
      sessionId,
      chunks.map((chunk) => new Document({ pageContent: chunk.content, metadata: { page_number: chunk.pageNumber } })),
    );

    const state: UploadState = { status: "success", sessionId, fileName: file.name };
    if (process.env.NODE_ENV === "development") {
      state.debugChunks = chunks.map((chunk) => ({ pageNumber: chunk.pageNumber, preview: chunk.content.slice(0, 80) }));
    }
    return state;
  } catch (error) {
    console.error("uploadPdf failed", error);
    // Se o salvamento falhou no meio, apaga o que já foi gravado para não deixar dados órfãos.
    if (sessionId) {
      try {
        await deleteBySession(sessionId);
      } catch (cleanupError) {
        console.error("deleteBySession failed", cleanupError);
      }
    }
    return { status: "error", message: unexpectedErrorMessage };
  }
}
