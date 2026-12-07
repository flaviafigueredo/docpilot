"use client";

import { useState } from "react";
import Chat from "./Chat";
import UploadForm from "./UploadForm";

type UploadedDocument = { sessionId: string; fileName: string };

// Alterna entre a tela de upload e a de chat. Nada é guardado ao fechar a aba.
export default function DocPilot() {
  const [uploaded, setUploaded] = useState<UploadedDocument | null>(null);

  if (uploaded) {
    return <Chat sessionId={uploaded.sessionId} fileName={uploaded.fileName} onReset={() => setUploaded(null)} />;
  }

  return (
    <main>
      <h1>DocPilot</h1>
      <p>Converse com seus documentos instantaneamente.</p>
      <UploadForm onUploaded={(sessionId, fileName) => setUploaded({ sessionId, fileName })} />
      <p>
        Não envie documentos pessoais ou sigilosos. O conteúdo é processado pela API gratuita do Google, que pode
        usá-lo para melhorar seus produtos, e fica salvo temporariamente.
      </p>
    </main>
  );
}
