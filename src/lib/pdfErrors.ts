// Erros que indicam problema do arquivo enviado (não do nosso sistema).
// Qualquer outro erro na leitura é tratado como falha inesperada nossa.
export class PdfPasswordError extends Error {
  constructor() {
    super("PDF is password protected");
    this.name = "PdfPasswordError";
  }
}

export class PdfTooManyPagesError extends Error {
  constructor(public readonly totalPages: number) {
    super(`PDF has ${totalPages} pages`);
    this.name = "PdfTooManyPagesError";
  }
}

export class InvalidPdfError extends Error {
  constructor(options?: ErrorOptions) {
    super("PDF is invalid or corrupted", options);
    this.name = "InvalidPdfError";
  }
}
