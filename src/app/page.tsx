import UploadForm from "./UploadForm";

export default function Home() {
  return (
    <main>
      <h1>DocPilot</h1>
      <p>Converse com seus documentos instantaneamente.</p>
      <UploadForm />
      <p>
        Não envie documentos pessoais ou sigilosos. O conteúdo é processado pela API gratuita do Google, que pode
        usá-lo para melhorar seus produtos, e fica salvo temporariamente.
      </p>
    </main>
  );
}
