import { Document } from "@langchain/core/documents";
import { describe, expect, it } from "vitest";
import { buildCitations, maxExcerptLength } from "./citation";

const chunk = (pageContent: string, pageNumber: number) =>
  new Document({ pageContent, metadata: { page_number: pageNumber } });

describe("buildCitations", () => {
  it("usa a página dos metadados e o texto do chunk, na ordem da busca", () => {
    expect(buildCitations([chunk("Texto  da\npágina três.", 3), chunk("Texto da página um.", 1)])).toEqual([
      { pageNumber: 3, excerpt: "Texto da página três." },
      { pageNumber: 1, excerpt: "Texto da página um." },
    ]);
  });

  it("encurta trecho longo sem partir palavra", () => {
    const [citation] = buildCitations([chunk("palavra ".repeat(100), 1)]);

    expect(citation.excerpt.length).toBeLessThanOrEqual(maxExcerptLength + 3);
    expect(citation.excerpt.endsWith("palavra...")).toBe(true);
  });

  it("não parte emoji quando não há espaço", () => {
    const [citation] = buildCitations([chunk(`${"a".repeat(maxExcerptLength - 1)}😀fim`, 1)]);

    expect(citation.excerpt).toBe(`${"a".repeat(maxExcerptLength - 1)}...`);
  });
});
