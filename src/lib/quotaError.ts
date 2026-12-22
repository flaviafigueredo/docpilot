// Reconhece o erro 429 (cota esgotada) do Gemini, tanto no upload quanto no chat.
export function isQuotaError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "status" in error && error.status === 429;
}
