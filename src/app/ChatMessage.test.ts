import { readdirSync, readFileSync } from "fs";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ChatMessage from "./ChatMessage";

const malicious = '<img src=x onerror="alert(1)"> **negrito**';

describe("ChatMessage", () => {
  it("mostra a resposta e o trecho como texto puro, sem virar HTML", () => {
    const html = renderToStaticMarkup(
      createElement(ChatMessage, {
        message: { role: "assistant", text: malicious, citations: [{ pageNumber: 1, excerpt: malicious }] },
      }),
    );

    expect(html).not.toContain("<img");
    expect(html.match(/&lt;img/g)).toHaveLength(2);
    expect(html).toContain("**negrito**");
  });

  it("nenhum arquivo do app usa dangerouslySetInnerHTML ou innerHTML", () => {
    const sourceDir = path.resolve(import.meta.dirname, "..");
    const files = readdirSync(sourceDir, { recursive: true, encoding: "utf8" }).filter(
      (file) => /\.tsx?$/.test(file) && !file.endsWith(".test.ts"),
    );

    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(readFileSync(path.join(sourceDir, file), "utf8"), file).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    }
  });
});
