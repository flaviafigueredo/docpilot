import { embeddingDimensions } from "../src/lib/documentEmbeddings";
import { chunksTableName, createPool } from "../src/lib/vectorStore";

// Seguro para rodar várias vezes: todo comando usa IF NOT EXISTS.
// session_id e page_number são gerados a partir da coluna metadata,
// porque a busca do LangChain filtra por metadata.
const statements = [
  "CREATE EXTENSION IF NOT EXISTS vector",
  `CREATE TABLE IF NOT EXISTS ${chunksTableName} (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    content text NOT NULL,
    embedding vector(${embeddingDimensions}) NOT NULL,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    session_id text GENERATED ALWAYS AS (metadata->>'session_id') STORED NOT NULL,
    page_number integer GENERATED ALWAYS AS ((metadata->>'page_number')::integer) STORED,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS ${chunksTableName}_session_id_idx ON ${chunksTableName} (session_id)`,
  `CREATE INDEX IF NOT EXISTS ${chunksTableName}_created_at_idx ON ${chunksTableName} (created_at)`,
];

async function main() {
  const pool = createPool();
  try {
    for (const statement of statements) {
      await pool.query(statement);
    }
    console.log(`Table "${chunksTableName}" is ready.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Failed to create tables:", error instanceof Error ? error.message : "unknown error");
  process.exit(1);
});
