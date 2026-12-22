import { CodedError } from "./codedError";

// Desiste de esperar depois do prazo, como withChatTimeout(model.invoke(prompt), 30_000).
// Existe porque o ChatGoogleGenerativeAI ignora a opção timeout do invoke fora do modo streaming.
// Só para de esperar: a chamada já enviada não é cancelada.
export async function withChatTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new CodedError("chatTimeout", `No answer within ${timeoutMs} ms`)), timeoutMs);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
