import { createHmac } from "node:crypto";
import { readEnv } from "./vectorStore";

// Só o hash vai para o banco. A chave impede descobrir o IP testando todos os endereços possíveis.
export function hashIp(clientIp: string): string {
  return createHmac("sha256", readEnv("IP_HASH_SECRET")).update(clientIp).digest("hex");
}
