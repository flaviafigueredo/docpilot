import { afterEach, expect, it, vi } from "vitest";
import { leaveChat } from "./leaveChat";

afterEach(() => {
  vi.useRealTimers();
});

it.each([
  ["a exclusão dá certo", async () => ({ status: "success" })],
  ["o servidor devolve erro", async () => ({ status: "error" })],
  ["a rede falha", () => Promise.reject(new Error("Failed to fetch"))],
])("volta à tela de envio quando %s", async (_label, deleteSession) => {
  const onReset = vi.fn();

  await leaveChat(deleteSession, onReset);

  expect(onReset).toHaveBeenCalledTimes(1);
});

it("volta à tela de envio depois de 5 segundos quando a exclusão nunca responde", async () => {
  vi.useFakeTimers();
  const onReset = vi.fn();

  const leaving = leaveChat(() => new Promise(() => {}), onReset);
  await vi.advanceTimersByTimeAsync(4_999);
  expect(onReset).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(1);
  await leaving;
  expect(onReset).toHaveBeenCalledTimes(1);
});
