import { PGVectorStore } from "@langchain/community/vectorstores/pgvector";
import type { Document } from "@langchain/core/documents";
import type { EmbeddingsInterface } from "@langchain/core/embeddings";
import pg, { type QueryConfig } from "pg";
import type { TextChunk } from "./chunking";
import { CodedError } from "./codedError";
import { embedTexts } from "./documentEmbeddings";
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

// Adapta o embedTexts ao formato do LangChain, para a pergunta e o upload usarem o mesmo modelo e dimensão.
// O embedQuery do LangChain não serve porque não aceita limite de tempo.
export function createEmbeddings(): EmbeddingsInterface {
  const apiKey = readEnv("GEMINI_API_KEY");
  return {
    embedDocuments: (texts) => embedTexts(apiKey, texts),
    embedQuery: async (text) => (await embedTexts(apiKey, [text]))[0],
  };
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

// Conexões reaproveitadas por todo o servidor, com os mesmos limites de tempo.
export function getSharedPool(): pg.Pool {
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
  // Vem antes do Gemini para a falta da DATABASE_URL não gastar cota.
  const pool = getSharedPool();
  // O Postgres não aceita o caractere nulo em colunas de texto.
  const contents = chunks.map((chunk) => chunk.content.replaceAll("\0", ""));
  const vectors = await embedTexts(readEnv("GEMINI_API_KEY"), contents);
  await pool.query(insertChunksSql, [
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

// Monta uma consulta com prazo próprio, como pool.query(buildTimedQuery("DELETE ... $1", [id], 5_000)).
// O pg aceita query_timeout por consulta, mas o tipo QueryConfig não declara esse campo.
export function buildTimedQuery(
  text: string,
  values: unknown[],
  timeoutMs: number,
): QueryConfig & { query_timeout: number } {
  return { text, values, query_timeout: timeoutMs };
}

// Apaga apenas os chunks de uma sessão. O prazo vale para a consulta, sem contar a espera pela conexão.
export async function deleteBySession(sessionId: string, timeoutMs = queryTimeoutMs): Promise<number> {
  assertSessionId(sessionId);
  const deleteSql = `DELETE FROM ${chunksTableName} WHERE session_id = $1`;
  const result = await getSharedPool().query(buildTimedQuery(deleteSql, [sessionId], timeoutMs));
  return result.rowCount ?? 0;
}
