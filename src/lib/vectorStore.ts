import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { PGVectorStore } from "@langchain/community/vectorstores/pgvector";
import { Document } from "@langchain/core/documents";
import pg from "pg";
import { CodedError } from "./codedError";
import { isValidSessionId } from "./sessionId";

export const embeddingDimensions = 768;
export const chunksTableName = "chunks";

export function readEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new CodedError(`missingEnv:${name}`, `Missing environment variable: ${name}`);
  }
  return value;
}

export function createPool(): pg.Pool {
  return new pg.Pool({ connectionString: readEnv("DATABASE_URL") });
}

// A chave é passada explicitamente, e outputDimensionality força vetores de 768 dimensões.
export function createEmbeddings(): GoogleGenerativeAIEmbeddings {
  return new GoogleGenerativeAIEmbeddings({
    apiKey: readEnv("GEMINI_API_KEY"),
    model: "gemini-embedding-2",
    outputDimensionality: embeddingDimensions,
  });
}

// A tabela é criada por scripts/createTables.ts, então o store só lê e escreve nela.
// Não exportada: quem chama deve usar as funções com escopo de sessão abaixo.
function createVectorStore(
  pool: pg.Pool,
  embeddings = createEmbeddings(),
): PGVectorStore {
  return new PGVectorStore(embeddings, {
    pool,
    tableName: chunksTableName,
    columns: {
      idColumnName: "id",
      vectorColumnName: "embedding",
      contentColumnName: "content",
      metadataColumnName: "metadata",
    },
    distanceStrategy: "cosine",
  });
}

function assertSessionId(sessionId: string): void {
  if (!isValidSessionId(sessionId)) {
    throw new Error("Invalid sessionId: expected a UUID");
  }
}

let sharedPool: pg.Pool | undefined;

function getSharedPool(): pg.Pool {
  sharedPool ??= createPool();
  return sharedPool;
}

export async function closeVectorStorePool(): Promise<void> {
  const pool = sharedPool;
  sharedPool = undefined;
  await pool?.end();
}

// Salva os chunks, sempre marcando cada um com o session_id.
export async function addChunksBySession(sessionId: string, chunks: Document[]): Promise<void> {
  assertSessionId(sessionId);
  const tagged = chunks.map(
    (chunk) => new Document({ pageContent: chunk.pageContent, metadata: { ...chunk.metadata, session_id: sessionId } }),
  );
  await createVectorStore(getSharedPool()).addDocuments(tagged);
}

// Busca apenas os chunks de uma sessão (a chave de filtro é sempre session_id).
export async function searchBySession(sessionId: string, query: string, k: number): Promise<Document[]> {
  assertSessionId(sessionId);
  return createVectorStore(getSharedPool()).similaritySearch(query, k, { session_id: sessionId });
}

// Apaga apenas os chunks de uma sessão.
export async function deleteBySession(sessionId: string): Promise<number> {
  assertSessionId(sessionId);
  const result = await getSharedPool().query(`DELETE FROM ${chunksTableName} WHERE session_id = $1`, [sessionId]);
  return result.rowCount ?? 0;
}
