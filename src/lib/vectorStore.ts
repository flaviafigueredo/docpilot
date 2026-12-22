import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { PGVectorStore } from "@langchain/community/vectorstores/pgvector";
import type { Document } from "@langchain/core/documents";
import pg from "pg";
import type { TextChunk } from "./chunking";
import { CodedError } from "./codedError";
import { embeddingDimensions, embeddingModel, embedTexts } from "./documentEmbeddings";
import { createRequestId, describeError, logEvent } from "./logEvent";
import { isValidSessionId } from "./sessionId";

export const chunksTableName = "chunks";
const connectionTimeoutMs = 10_000;
const queryTimeoutMs = 15_000;

export function readEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new CodedError(`missingEnv:${name}`, `Missing environment variable: ${name}`);
  }
  return value;
}

// Sem um ouvinte de "error", a queda de uma conexão parada derrubaria o servidor inteiro.
export function createPool(): pg.Pool {
  const pool = new pg.Pool({
    connectionString: readEnv("DATABASE_URL"),
    connectionTimeoutMillis: connectionTimeoutMs,
    query_timeout: queryTimeoutMs,
  });
  pool.on("error", (error) => {
    logEvent("databasePoolFailed", { requestId: createRequestId(), ...describeError(error) });
  });
  return pool;
}

// Gera o vetor da pergunta, com o mesmo modelo e a mesma dimensão dos vetores gravados.
// maxRetries baixo evita que uma falha do Gemini gaste a cota e deixe a pessoa esperando.
export function createEmbeddings(): GoogleGenerativeAIEmbeddings {
  return new GoogleGenerativeAIEmbeddings({
    apiKey: readEnv("GEMINI_API_KEY"),
    model: embeddingModel,
    outputDimensionality: embeddingDimensions,
    maxRetries: 1,
  });
}

// A tabela é criada por scripts/createTables.ts, e o store só é usado na busca.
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

// Um único comando já é uma transação no Postgres: grava todas as linhas ou nenhuma.
// session_id e page_number vão em metadata porque as colunas são geradas a partir dela.
const insertChunksSql = `
  INSERT INTO ${chunksTableName} (content, embedding, metadata)
  SELECT content, embedding::vector, jsonb_build_object('session_id', $1::text, 'page_number', page_number)
  FROM unnest($2::text[], $3::text[], $4::integer[]) AS rows (content, embedding, page_number)
`;

// Salva os trechos de um PDF, como addChunksBySession(id, [{ content: "Texto", pageNumber: 1 }]).
// O INSERT é nosso porque o addDocuments da PGVectorStore escreve o erro do banco, com texto do PDF, no console.
export async function addChunksBySession(sessionId: string, chunks: TextChunk[]): Promise<void> {
  assertSessionId(sessionId);
  // O Postgres não aceita o caractere nulo em colunas de texto.
  const contents = chunks.map((chunk) => chunk.content.replaceAll("\0", ""));
  const vectors = await embedTexts(readEnv("GEMINI_API_KEY"), contents);
  await getSharedPool().query(insertChunksSql, [
    sessionId,
    contents,
    vectors.map((vector) => `[${vector.join(",")}]`),
    chunks.map((chunk) => chunk.pageNumber),
  ]);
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
