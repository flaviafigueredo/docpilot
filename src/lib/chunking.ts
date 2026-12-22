import { cleanText } from "./cleanText";

export type PageText = {
  pageNumber: number;
  text: string;
};

export type TextChunk = {
  content: string;
  pageNumber: number;
};

export const defaultChunkSize = 1000;
export const defaultChunkOverlap = 200;

type ChunkOptions = {
  chunkSize?: number;
  overlap?: number;
};

const sentenceEnds = new Set([".", "!", "?"]);

// Um "surrogate" é metade de um caractere especial (como emoji). Cortar entre as duas metades o quebra.
function isLowSurrogate(char: string | undefined): boolean {
  if (!char) {
    return false;
  }
  const code = char.charCodeAt(0);
  return code >= 0xdc00 && code <= 0xdfff;
}

// Escolhe onde terminar o trecho que começa em `start`, sem passar de `limit`.
// Prefere o fim de uma frase na segunda metade do trecho; senão, o último espaço.
// Se não houver espaço (palavra gigante), corta no limite sem partir um caractere especial.
function findCutPosition(text: string, start: number, limit: number): number {
  const minSentenceCut = start + Math.floor((limit - start) / 2);
  for (let position = limit; position >= minSentenceCut; position--) {
    if (text[position] === " " && sentenceEnds.has(text[position - 1])) {
      return position;
    }
  }

  const lastSpace = text.lastIndexOf(" ", limit);
  if (lastSpace > start) {
    return lastSpace;
  }

  return isLowSurrogate(text[limit]) ? limit - 1 : limit;
}

// Escolhe onde começa o próximo trecho: cerca de `overlap` caracteres antes do fim do atual,
// avançando até o começo da próxima palavra para não começar no meio dela.
function findNextStart(text: string, previousStart: number, end: number, overlap: number): number {
  const wanted = end - overlap;
  const space = text.indexOf(" ", wanted);
  let next: number;
  if (space !== -1 && space < end) {
    next = space + 1;
  } else {
    next = isLowSurrogate(text[wanted]) ? wanted + 1 : wanted;
  }
  // Garante que o texto sempre avança, mesmo se o corte foi muito curto.
  return next > previousStart ? next : end;
}

// Divide o texto de cada página em trechos de até chunkSize caracteres, cortando em espaços.
// Cada trecho repete o final do anterior (overlap) para não perder contexto no corte.
// Os trechos nunca atravessam páginas, então o número da página sempre fica correto.
export function splitIntoChunks(pages: PageText[], options: ChunkOptions = {}): TextChunk[] {
  const chunkSize = options.chunkSize ?? defaultChunkSize;
  const overlap = options.overlap ?? defaultChunkOverlap;

  if (chunkSize <= 0) {
    throw new Error("chunkSize must be greater than zero");
  }
  if (overlap < 0 || overlap >= chunkSize) {
    throw new Error("overlap must be zero or more and smaller than chunkSize");
  }

  const chunks: TextChunk[] = [];

  for (const page of pages) {
    // Limpa antes de cortar para medir só o texto útil.
    const text = cleanText(page.text);
    if (text.length === 0) {
      continue;
    }

    let start = 0;
    while (start < text.length) {
      const isLastChunk = start + chunkSize >= text.length;
      const end = isLastChunk ? text.length : findCutPosition(text, start, start + chunkSize);

      const content = text.slice(start, end).trim();
      if (content.length > 0) {
        chunks.push({ content, pageNumber: page.pageNumber });
      }
      // O último trecho já chegou ao fim da página, então não gera um trecho só de overlap.
      if (isLastChunk) {
        break;
      }
      start = findNextStart(text, start, end, overlap);
    }
  }

  return chunks;
}
