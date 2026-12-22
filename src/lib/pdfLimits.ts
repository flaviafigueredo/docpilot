export const maxFileBytes = 4 * 1024 * 1024;
export const maxPages = 20;
export const maxTextCharacters = 60_000;
export const maxChunks = 80;

export const fileTooLargeMessage = "Envie um PDF de até 4 MB e 20 páginas.";
export const tooMuchTextMessage = "Este PDF tem texto demais para o demo. Envie um menor.";
export const noTextMessage = "Não consegui ler este PDF. Ele parece ser uma imagem.";
export const unexpectedErrorMessage = "Algo deu errado. Tente novamente.";
export const notPdfMessage = "Este arquivo não é um PDF. Envie um arquivo .pdf.";
export const corruptedPdfMessage = "Não consegui ler este PDF. Ele pode estar corrompido. Tente outro arquivo.";
export const passwordPdfMessage = "Este PDF tem senha. Envie um PDF sem senha.";
