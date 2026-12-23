export type UsageKind = "upload" | "question";
export type UsageScope = "ip" | "global";
export type UsageLimits = Record<UsageKind, Record<UsageScope, number>>;

// Bem acima do uso esperado do demo, para um zero a mais digitado por engano não liberar o uso.
const maxLimit = 10_000;

function readLimit(name: string, defaultLimit: number): number {
  const text = process.env[name]?.trim() ?? "";
  const isAccepted = /^\d+$/.test(text) && Number(text) <= maxLimit;
  return isAccepted ? Number(text) : defaultLimit;
}

// Lê os limites por dia. Variável ausente ou inválida usa o valor do PRD, para um erro de digitação não liberar o uso.
// O valor 0 fecha o recurso: todo uso é recusado.
export function readUsageLimits(): UsageLimits {
  return {
    upload: {
      ip: readLimit("UPLOAD_LIMIT_PER_IP", 2),
      global: readLimit("UPLOAD_LIMIT_GLOBAL", 10),
    },
    question: {
      ip: readLimit("QUESTION_LIMIT_PER_IP", 10),
      global: readLimit("QUESTION_LIMIT_GLOBAL", 50),
    },
  };
}
