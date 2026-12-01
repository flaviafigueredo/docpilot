import { describe, expect, it } from "vitest";
import { splitIntoChunks } from "./chunking";

// Gera texto fictício sem usar nenhum PDF real.
function fakeText(length: number): string {
  return "palavra ".repeat(Math.ceil(length / 8)).slice(0, length);
}

describe("splitIntoChunks", () => {
  it("divide um texto longo em trechos de no máximo chunkSize", () => {
    const chunks = splitIntoChunks([{ pageNumber: 1, text: fakeText(2500) }], { chunkSize: 1000, overlap: 200 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(1000);
    }
  });

  it("mantém um texto curto em um único trecho", () => {
    const chunks = splitIntoChunks([{ pageNumber: 3, text: "Texto curto de teste." }]);
    expect(chunks).toEqual([{ content: "Texto curto de teste.", pageNumber: 3 }]);
  });

  it("repete o final de um trecho no começo do próximo (overlap)", () => {
    const text = Array.from({ length: 300 }, (_, i) => String.fromCharCode(97 + (i % 26))).join("");
    const chunks = splitIntoChunks([{ pageNumber: 1, text }], { chunkSize: 100, overlap: 20 });
    expect(chunks[0].content.slice(-20)).toBe(chunks[1].content.slice(0, 20));
    expect(chunks[1].content.slice(-20)).toBe(chunks[2].content.slice(0, 20));
  });

  it("não cria um último trecho feito só de overlap", () => {
    const chunks = splitIntoChunks([{ pageNumber: 1, text: "a".repeat(100) }], { chunkSize: 100, overlap: 20 });
    expect(chunks).toHaveLength(1);
  });

  it("ignora páginas vazias ou só com espaços", () => {
    const chunks = splitIntoChunks([
      { pageNumber: 1, text: "" },
      { pageNumber: 2, text: "   \n\t  " },
      { pageNumber: 3, text: "Conteúdo da terceira página." },
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].pageNumber).toBe(3);
  });

  it("devolve lista vazia quando nenhuma página tem texto", () => {
    expect(splitIntoChunks([{ pageNumber: 1, text: " " }])).toEqual([]);
  });

  it("preserva o número da página de cada trecho", () => {
    const chunks = splitIntoChunks(
      [
        { pageNumber: 1, text: fakeText(300) },
        { pageNumber: 2, text: fakeText(300) },
      ],
      { chunkSize: 100, overlap: 10 },
    );
    expect(new Set(chunks.map((chunk) => chunk.pageNumber))).toEqual(new Set([1, 2]));
    expect(chunks.filter((chunk) => chunk.pageNumber === 1).length).toBeGreaterThan(1);
  });

  it("nunca começa nem termina um trecho no meio de uma palavra", () => {
    const words = Array.from({ length: 400 }, (_, i) => `palavra${i}`);
    const text = words.join(" ");
    const wordSet = new Set(words);
    const chunks = splitIntoChunks([{ pageNumber: 1, text }], { chunkSize: 200, overlap: 40 });

    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) {
      const chunkWords = chunk.content.split(" ");
      expect(wordSet.has(chunkWords[0])).toBe(true);
      expect(wordSet.has(chunkWords[chunkWords.length - 1])).toBe(true);
      expect(chunk.content.length).toBeLessThanOrEqual(200);
    }
  });

  it("mantém um overlap de cerca de 200 caracteres com o tamanho padrão", () => {
    const words = Array.from({ length: 600 }, (_, i) => `palavra${i}`);
    const chunks = splitIntoChunks([{ pageNumber: 1, text: words.join(" ") }]);
    expect(chunks.length).toBeGreaterThan(2);
    const [first, second] = [chunks[0].content, chunks[1].content];
    // Maior trecho que termina o primeiro chunk e começa o segundo.
    let overlapLength = 0;
    for (let length = Math.min(first.length, second.length); length > 0; length--) {
      if (first.endsWith(second.slice(0, length))) {
        overlapLength = length;
        break;
      }
    }
    expect(overlapLength).toBeGreaterThan(150);
    expect(overlapLength).toBeLessThanOrEqual(200);
  });

  it("prefere cortar no fim de uma frase", () => {
    const sentence = "Esta é uma frase de teste com tamanho médio.";
    const text = Array.from({ length: 30 }, () => sentence).join(" ");
    const chunks = splitIntoChunks([{ pageNumber: 1, text }], { chunkSize: 200, overlap: 40 });
    for (const chunk of chunks.slice(0, -1)) {
      expect(chunk.content.endsWith(".")).toBe(true);
    }
  });

  it("não parte emoji ao meio, com ou sem espaços", () => {
    const loneSurrogate = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    const withSpaces = Array.from({ length: 200 }, () => "ola 😀 mundo").join(" ");
    const withoutSpaces = "😀".repeat(300);

    for (const text of [withSpaces, withoutSpaces]) {
      const chunks = splitIntoChunks([{ pageNumber: 1, text }], { chunkSize: 101, overlap: 21 });
      expect(chunks.length).toBeGreaterThan(1);
      for (const chunk of chunks) {
        expect(loneSurrogate.test(chunk.content)).toBe(false);
      }
    }
  });

  it("corta uma palavra gigante no limite sem travar", () => {
    const chunks = splitIntoChunks([{ pageNumber: 1, text: "x".repeat(450) }], { chunkSize: 100, overlap: 20 });
    expect(chunks.length).toBeGreaterThan(4);
    expect(chunks.every((chunk) => chunk.content.length <= 100)).toBe(true);
  });

  it("não deixa um trecho atravessar páginas", () => {
    const chunks = splitIntoChunks(
      [
        { pageNumber: 1, text: "primeira pagina" },
        { pageNumber: 2, text: "segunda pagina" },
      ],
      { chunkSize: 100, overlap: 10 },
    );
    expect(chunks).toEqual([
      { content: "primeira pagina", pageNumber: 1 },
      { content: "segunda pagina", pageNumber: 2 },
    ]);
  });

  it("rejeita overlap maior ou igual ao tamanho do trecho", () => {
    expect(() => splitIntoChunks([], { chunkSize: 100, overlap: 100 })).toThrow();
  });
});
