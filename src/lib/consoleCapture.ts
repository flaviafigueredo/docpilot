import { inspect } from "node:util";
import { expect, vi } from "vitest";

// Apoio aos testes: observa tudo o que o código escreve no console.
const consoleSpies = (["log", "error", "warn"] as const).map((method) => vi.spyOn(console, method));

export const anyRequestId = expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);

export function silenceConsole(): void {
  consoleSpies.forEach((spy) => spy.mockReset().mockImplementation(() => {}));
}

export function breakConsole(): void {
  consoleSpies.forEach((spy) =>
    spy.mockReset().mockImplementation(() => {
      throw new Error("console unavailable");
    }),
  );
}

// Junta todos os argumentos de todas as chamadas, para procurar textos proibidos.
// Usa inspect porque o JSON.stringify esconde a mensagem dos objetos de erro.
export function readConsoleText(): string {
  const options = { depth: null, maxArrayLength: null, maxStringLength: null };
  return consoleSpies
    .flatMap((spy) => spy.mock.calls.flat())
    .map((argument) => (typeof argument === "string" ? argument : inspect(argument, options)))
    .join("\n");
}

// Cada evento é uma chamada com um único argumento, em JSON.
export function readLoggedEvents(): unknown[] {
  return consoleSpies.flatMap((spy) =>
    spy.mock.calls.map((args) => {
      expect(args).toHaveLength(1);
      return JSON.parse(args[0]);
    }),
  );
}
