// Remove os nulos e junta espaços e quebras de linha, como cleanText(" um\n dois ") => "um dois".
// Os trechos e a pergunta passam por aqui, para os vetores dos dois lados saírem de textos no mesmo formato.
// Os nulos saem primeiro porque o Postgres não os aceita e porque eles podem separar dois espaços.
export function cleanText(text: string): string {
  return text.replaceAll("\0", "").replace(/\s+/g, " ").trim();
}
