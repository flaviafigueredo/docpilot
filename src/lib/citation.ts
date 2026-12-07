import type { Document } from "@langchain/core/documents";

export type Citation = { pageNumber: number; excerpt: string };

export const maxExcerptLength = 200;

// Encurta o trecho no último espaço antes do limite, sem partir palavra.
function shorten(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxExcerptLength) {
    return clean;
  }
  const cut = clean.slice(0, maxExcerptLength + 1);
  const lastSpace = cut.lastIndexOf(" ");
  // Sem espaço, corta no limite e remove metade de emoji que tenha sobrado.
  const end = lastSpace > 0 ? lastSpace : maxExcerptLength;
  return `${cut.slice(0, end).replace(/[\uD800-\uDBFF]$/, "")}...`;
}

// A citação vem só dos chunks recuperados, nunca do texto do modelo.
export function buildCitations(chunks: Document[]): Citation[] {
  return chunks.map((chunk) => ({
    pageNumber: Number(chunk.metadata.page_number),
    excerpt: shorten(chunk.pageContent),
  }));
}
