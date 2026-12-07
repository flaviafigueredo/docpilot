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

type UploadFormProps = { onUploaded: (sessionId: string, fileName: string) => void };

export default function UploadForm({ onUploaded }: UploadFormProps) {
  const [state, formAction, isPending] = useActionState(async (previousState: UploadState, formData: FormData) => {
    const result = await submitPdf(previousState, formData);
    if (result.status === "success" && result.sessionId && result.fileName) {
      onUploaded(result.sessionId, result.fileName);
    }
    return result;
  }, initialState);

  return (
    <form action={formAction}>
      <label htmlFor="pdfFile">Selecionar PDF</label>
      <input id="pdfFile" name="file" type="file" accept="application/pdf" required disabled={isPending} />
      <button type="submit" disabled={isPending}>
        Enviar
      </button>

      {isPending && <p role="status">Lendo documento...</p>}
      {state.status === "error" && <p role="alert">{state.message}</p>}
    </form>
  );
}
