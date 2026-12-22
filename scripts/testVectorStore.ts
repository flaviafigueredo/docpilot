import { embeddingDimensions } from "../src/lib/documentEmbeddings";
import {
  addChunksBySession,
  closeVectorStorePool,
  createEmbeddings,
  deleteBySession,
  searchBySession,
} from "../src/lib/vectorStore";

const sessionA = crypto.randomUUID();
const sessionB = crypto.randomUUID();

async function expectRejected(action: () => Promise<unknown>, label: string) {
  try {
    await action();
  } catch {
    return;
  }
  throw new Error(`Expected rejection but ${label} was accepted`);
}

async function main() {
  try {
    const embeddings = createEmbeddings();

    const vector = await embeddings.embedQuery("dimension check");
    console.log(`Vector size: ${vector.length}`);
    if (vector.length !== embeddingDimensions) {
      throw new Error(`Expected ${embeddingDimensions} dimensions, got ${vector.length}`);
    }

    await addChunksBySession(sessionA, [
      { content: "The fictional company Alpha sells blue bicycles in Lisbon.", pageNumber: 1 },
      { content: "Alpha was founded by a fictional engineer named Marta.", pageNumber: 2 },
    ]);
    await addChunksBySession(sessionB, [
      { content: "The fictional company Beta grows green tomatoes in Porto.", pageNumber: 1 },
    ]);

    const query = "What does the company sell or grow?";
    const resultsA = await searchBySession(sessionA, query, 5);
    const resultsB = await searchBySession(sessionB, query, 5);

    console.log(`\nSession A found ${resultsA.length} chunk(s):`);
    resultsA.forEach((doc) => console.log(`  page ${doc.metadata.page_number}: ${doc.pageContent}`));
    console.log(`Session B found ${resultsB.length} chunk(s):`);
    resultsB.forEach((doc) => console.log(`  page ${doc.metadata.page_number}: ${doc.pageContent}`));

    const aSeesB = resultsA.some((doc) => doc.pageContent.includes("Beta"));
    const bSeesA = resultsB.some((doc) => doc.pageContent.includes("Alpha"));
    if (aSeesB || bSeesA || resultsA.length !== 2 || resultsB.length !== 1) {
      throw new Error("Isolation failed: a session saw text from another session");
    }
    const pagesA = resultsA.map((doc) => doc.metadata.page_number).sort();
    if (pagesA.join() !== "1,2") {
      throw new Error(`Expected pages 1,2 in session A, got ${pagesA.join()}`);
    }
    console.log("\nOK: each session sees only its own text.");

    for (const badId of ["", "not-a-uuid"]) {
      await expectRejected(() => searchBySession(badId, query, 5), `search with "${badId}"`);
      await expectRejected(() => deleteBySession(badId), `delete with "${badId}"`);
    }
    console.log("OK: empty and invalid sessionId are rejected.");
  } finally {
    const deletedA = await deleteBySession(sessionA);
    const deletedB = await deleteBySession(sessionB);
    console.log(`Cleanup: ${deletedA + deletedB} test row(s) deleted.`);
    await closeVectorStorePool();
  }
}

main().catch((error: unknown) => {
  console.error("Test failed:", error instanceof Error ? error.message : "unknown error");
  process.exit(1);
});
