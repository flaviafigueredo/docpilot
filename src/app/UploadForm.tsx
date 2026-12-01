"use client";

import { useActionState } from "react";
import { fileTooLargeMessage, maxFileBytes, unexpectedErrorMessage } from "@/lib/pdfLimits";
import { uploadPdf, type UploadState } from "./actions";

const initialState: UploadState = { status: "idle" };

// Confere o tamanho antes de enviar, porque o Next corta a conexão de corpos acima do limite.
// Se a chamada ao servidor falhar, devolve o erro genérico para o "Lendo documento..." sair da tela.
async function submitPdf(previousState: UploadState, formData: FormData): Promise<UploadState> {
  const file = formData.get("file");
  if (file instanceof File && file.size > maxFileBytes) {
    return { status: "error", message: fileTooLargeMessage };
  }

  try {
    return await uploadPdf(previousState, formData);
  } catch {
    return { status: "error", message: unexpectedErrorMessage };
  }
}

export default function UploadForm() {
  const [state, formAction, isPending] = useActionState(submitPdf, initialState);

  return (
    <form action={formAction}>
      <label htmlFor="pdfFile">Selecionar PDF</label>
      <input id="pdfFile" name="file" type="file" accept="application/pdf" required disabled={isPending} />
      <button type="submit" disabled={isPending}>
        Enviar
      </button>

      {isPending && <p role="status">Lendo documento...</p>}
      {state.status === "error" && <p role="alert">{state.message}</p>}
      {state.status === "success" && !isPending && <p role="status">Documento pronto: {state.fileName}</p>}

      {state.debugChunks && !isPending && (
        <section>
          <h2>Chunks criados: {state.debugChunks.length}</h2>
          <ol>
            {state.debugChunks.map((chunk, index) => (
              <li key={index}>
                (página {chunk.pageNumber}) {chunk.preview}
              </li>
            ))}
          </ol>
        </section>
      )}
    </form>
  );
}
