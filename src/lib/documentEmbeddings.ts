import { GoogleGenAI, type Content } from "@google/genai";
import { CodedError } from "./codedError";

export const embeddingModel = "gemini-embedding-2";
export const embeddingDimensions = 768;
export const embeddingTimeoutMs = 30_000;

// Cada texto vai em um Content próprio, porque o SDK junta textos soltos em um vetor só.
function buildContent(text: string): Content {
  return { role: "user", parts: [{ text }] };
}

function isValidVector(vector: unknown): vector is number[] {
  return Array.isArray(vector) && vector.length === embeddingDimensions && vector.every(Number.isFinite);
}

// Gera um vetor por texto, em uma única chamada, como embedTexts(apiKey, ["texto 1", "texto 2"]).
// Usa o SDK direto porque o embedDocuments do LangChain esconde o erro 429 e devolve vetores vazios.
export async function embedTexts(apiKey: string, texts: string[]): Promise<number[][]> {
  const client = new GoogleGenAI({ apiKey, httpOptions: { timeout: embeddingTimeoutMs } });
  const { embeddings } = await client.models.embedContent({
    model: embeddingModel,
    contents: texts.map(buildContent),
    config: { outputDimensionality: embeddingDimensions },
  });
  const vectors = (embeddings ?? []).map((embedding) => embedding.values);

  if (vectors.length !== texts.length || !vectors.every(isValidVector)) {
    const sizes = [...new Set(vectors.map((vector) => vector?.length ?? 0))].join(", ");
    throw new CodedError(
      "invalidEmbedding",
      `Expected ${texts.length} vectors of ${embeddingDimensions} numbers, got ${vectors.length} with sizes: ${sizes}`,
    );
  }
  return vectors;
}
