import { splitIntoChunks, type PageText, type TextChunk } from "./chunking";
import { cleanText } from "./cleanText";
import { maxChunks, maxTextCharacters } from "./pdfLimits";

// Divide o PDF em trechos, como buildDocumentChunks([{ pageNumber: 1, text: "Texto" }]).
// Devolve null se o texto passar do teto, porque cortar deixaria o chat responder com um documento incompleto.
export function buildDocumentChunks(pages: PageText[]): TextChunk[] | null {
  // A limpeza vem antes da contagem para espaços repetidos e nulos não gastarem o teto.
  const cleanPages = pages.map((page) => ({ ...page, text: cleanText(page.text) }));
  const characterCount = cleanPages.reduce((total, page) => total + page.text.length, 0);
  if (characterCount > maxTextCharacters) {
    return null;
  }
  const chunks = splitIntoChunks(cleanPages);
  return chunks.length > maxChunks ? null : chunks;
}
