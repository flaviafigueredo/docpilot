import { expect, it } from "vitest";
import { splitIntoChunks } from "./chunking";
import { buildDocumentChunks } from "./documentChunks";
import { maxChunks } from "./pdfLimits";

function buildShortPages(count: number) {
  return Array.from({ length: count }, (_, index) => ({ pageNumber: index + 1, text: "Texto curto." }));
}

it("aceita exatamente 60.000 caracteres, sem cortar o fim do texto", () => {
  const chunks = buildDocumentChunks([{ pageNumber: 1, text: `${"a".repeat(59_997)}fim` }]);

  expect(chunks).toHaveLength(75);
  expect(chunks?.at(-1)?.content.endsWith("fim")).toBe(true);
});

it("soma os caracteres de todas as páginas: aceita 60.000 e recusa 60.001", () => {
  const firstPage = { pageNumber: 1, text: "a".repeat(30_000) };
  const allowedPages = [firstPage, { pageNumber: 2, text: "a".repeat(30_000) }];
  const refusedPages = [firstPage, { pageNumber: 2, text: "a".repeat(30_001) }];

  // Garante que os trechos cabem no teto deles, então só o de caracteres pode recusar.
  expect(splitIntoChunks(refusedPages).length).toBeLessThanOrEqual(maxChunks);
  expect(buildDocumentChunks(allowedPages)).not.toBeNull();
  expect(buildDocumentChunks(refusedPages)).toBeNull();
});

it("não conta os caracteres nulos no limite", () => {
  expect(buildDocumentChunks([{ pageNumber: 1, text: `${"a".repeat(60_000)}\0\0` }])).toHaveLength(75);
});

it("conta espaços e quebras de linha repetidos como um só", () => {
  const spaces = " \n".repeat(40_000);

  expect(buildDocumentChunks([{ pageNumber: 1, text: spaces }])).toEqual([]);
  expect(buildDocumentChunks([{ pageNumber: 1, text: `um${spaces}dois` }])).toEqual([
    { content: "um dois", pageNumber: 1 },
  ]);
});

it("aceita 80 trechos e recusa 81", () => {
  expect(buildDocumentChunks(buildShortPages(80))).toHaveLength(80);
  expect(buildDocumentChunks(buildShortPages(81))).toBeNull();
});

it("remove os nulos antes de dividir e não cria trecho vazio", () => {
  const pages = [
    { pageNumber: 1, text: "\0 \0\n\0" },
    { pageNumber: 2, text: "Te\0xto" },
  ];

  expect(buildDocumentChunks(pages)).toEqual([{ content: "Texto", pageNumber: 2 }]);
});
