// Lista fechada de códigos, para nenhum texto livre virar código por engano.
export type OwnErrorCode = "emptyAnswer" | "chatTimeout" | "invalidEmbedding" | `missingEnv:${string}`;

// Erro nosso com um código curto. O log registra só o código, nunca a mensagem.
export class CodedError extends Error {
  constructor(
    public readonly code: OwnErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CodedError";
  }
}
