import { extractText, getDocumentProxy } from "unpdf";
import type { PageText } from "./chunking";
import { InvalidPdfError, PdfPasswordError, PdfTooManyPagesError } from "./pdfErrors";
import { maxPages } from "./pdfLimits";

export type PdfReadResult = {
  pages: PageText[];
};

// Nomes das exceções do pdf.js que indicam um arquivo PDF inválido ou danificado.
const invalidPdfErrorNames = new Set([
  "InvalidPDFException",
  "FormatError",
  "XRefParseException",
  "XRefEntryException",
  "ParserEOFException",
]);

// Traduz a exceção do pdf.js para um erro nosso. Erros desconhecidos continuam como estão,
// para serem tratados como falha inesperada.
function classifyReadError(error: unknown): unknown {
  const name = error instanceof Error ? error.name : "";
  if (name === "PasswordException") {
    return new PdfPasswordError();
  }
  if (invalidPdfErrorNames.has(name)) {
    return new InvalidPdfError({ cause: error });
  }
  return error;
}

// Lê o PDF e devolve o texto de cada página, com o número da página (começa em 1).
// O número de páginas é conferido antes de extrair qualquer texto.
export async function extractPdfText(data: Uint8Array): Promise<PdfReadResult> {
  try {
    const pdf = await getDocumentProxy(data);
    if (pdf.numPages > maxPages) {
      throw new PdfTooManyPagesError(pdf.numPages);
    }
    const { text } = await extractText(pdf, { mergePages: false });
    return {
      pages: text.map((pageText, index) => ({ pageNumber: index + 1, text: pageText })),
    };
  } catch (error) {
    throw classifyReadError(error);
  }
}
