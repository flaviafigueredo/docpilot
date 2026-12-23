import { resetTimeoutMs } from "@/lib/chatLimits";
import { withChatTimeout } from "@/lib/withChatTimeout";

// Apaga a sessão e volta à tela de envio, como await leaveChat(() => resetSession(sessionId), onReset).
// Volta mesmo se a exclusão falhar ou passar do prazo. O servidor só registra o erro se o pedido chegar até ele,
// e os trechos que sobrarem saem em uma faxina depois de 24 horas.
export async function leaveChat(deleteSession: () => Promise<unknown>, onReset: () => void): Promise<void> {
  try {
    await withChatTimeout(deleteSession(), resetTimeoutMs);
  } catch {
    // Uma falha de rede ou uma resposta que não chega não pode prender a pessoa no chat.
  }
  onReset();
}
