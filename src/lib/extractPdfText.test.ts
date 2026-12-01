import { beforeEach, describe, expect, it, vi } from "vitest";
import { InvalidPdfError, PdfPasswordError, PdfTooManyPagesError } from "./pdfErrors";

// Só a leitura de PDF é simulada quando o teste pede. Por padrão usa o unpdf de verdade.
// Nenhum teste aqui chama o Gemini.
vi.mock("unpdf", async (importOriginal) => {
  const original = await importOriginal<typeof import("unpdf")>();
  return {
    ...original,
    getDocumentProxy: vi.fn(original.getDocumentProxy),
    extractText: vi.fn(original.extractText),
  };
});

const unpdf = await import("unpdf");
const { extractPdfText } = await import("./extractPdfText");

const getDocumentProxy = vi.mocked(unpdf.getDocumentProxy);
const extractText = vi.mocked(unpdf.extractText);

function fakeDocument(numPages: number) {
  return { numPages } as unknown as Awaited<ReturnType<typeof unpdf.getDocumentProxy>>;
}

function namedError(name: string): Error {
  const error = new Error(`pdfjs error ${name}`);
  error.name = name;
  return error;
}

describe("extractPdfText", () => {
  beforeEach(() => {
    extractText.mockClear();
  });

  it("aceita um PDF com exatamente 20 páginas", async () => {
    getDocumentProxy.mockResolvedValueOnce(fakeDocument(20));
    extractText.mockResolvedValueOnce({ totalPages: 20, text: Array.from({ length: 20 }, (_, i) => `p${i + 1}`) });
    const result = await extractPdfText(new Uint8Array());
    expect(result.pages).toHaveLength(20);
    expect(result.pages[0]).toEqual({ pageNumber: 1, text: "p1" });
  });

  it("recusa PDF com 21 páginas sem extrair o texto de nenhuma", async () => {
    getDocumentProxy.mockResolvedValueOnce(fakeDocument(21));
    await expect(extractPdfText(new Uint8Array())).rejects.toBeInstanceOf(PdfTooManyPagesError);
    expect(extractText).not.toHaveBeenCalled();
  });

  it("traduz PDF protegido por senha para PdfPasswordError", async () => {
    getDocumentProxy.mockRejectedValueOnce(namedError("PasswordException"));
    await expect(extractPdfText(new Uint8Array())).rejects.toBeInstanceOf(PdfPasswordError);
  });

  it("traduz as exceções de arquivo inválido para InvalidPdfError", async () => {
    for (const name of ["InvalidPDFException", "FormatError", "XRefParseException", "ParserEOFException"]) {
      getDocumentProxy.mockRejectedValueOnce(namedError(name));
      await expect(extractPdfText(new Uint8Array())).rejects.toBeInstanceOf(InvalidPdfError);
    }
  });

  it("deixa passar erros desconhecidos sem classificar como erro do arquivo", async () => {
    getDocumentProxy.mockRejectedValueOnce(new Error("worker failed to load"));
    const promise = extractPdfText(new Uint8Array());
    await expect(promise).rejects.toThrow("worker failed to load");
    await expect(promise).rejects.not.toBeInstanceOf(InvalidPdfError);
  });

  it("trata %PDF- seguido de lixo como arquivo inválido (leitura real)", async () => {
    await expect(extractPdfText(new TextEncoder().encode("%PDF-1.7 lixo lixo lixo"))).rejects.toBeInstanceOf(
      InvalidPdfError,
    );
  });
});
