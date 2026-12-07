import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { readEnv } from "./vectorStore";

// A chave é passada explicitamente ao LangChain.
export function createChatModel(): ChatGoogleGenerativeAI {
  return new ChatGoogleGenerativeAI({
    apiKey: readEnv("GEMINI_API_KEY"),
    model: "gemini-3.5-flash-lite",
    temperature: 0,
    maxRetries: 2,
  });
}
