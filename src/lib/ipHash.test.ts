import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readClientIp } from "./clientIp";
import { hashIp } from "./ipHash";

function hashForwarded(ip: string): string {
  return hashIp(readClientIp(new Headers({ "x-forwarded-for": ip })));
}

beforeEach(() => {
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("IP_HASH_SECRET", "fake-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it("gera sempre o mesmo hash hexadecimal para o mesmo IP", () => {
  expect(hashIp("203.0.113.7")).toMatch(/^[0-9a-f]{64}$/);
  expect(hashIp("203.0.113.7")).toBe(hashIp("203.0.113.7"));
  expect(hashIp("203.0.113.7")).not.toBe(hashIp("203.0.113.8"));
});

// Valor calculado fora do projeto. Um SHA-256 simples com a chave junto daria outro resultado.
it("gera o HMAC-SHA256 esperado, e outro hash com outra chave", () => {
  const expectedHash = "3734fece8f4eb986ae82b78666d75fad73f006fb3b499381499a60448ed166eb";
  expect(hashIp("203.0.113.7")).toBe(expectedHash);

  vi.stubEnv("IP_HASH_SECRET", "other-secret");
  expect(hashIp("203.0.113.7")).not.toBe(expectedHash);
});

it("gera o mesmo hash para IPv6 do mesmo /64 e outro hash fora dele", () => {
  expect(hashForwarded("2001:db8:1:2::1")).toBe(hashForwarded("2001:db8:1:2:a:b:c:d"));
  expect(hashForwarded("2001:db8:1:2::1")).not.toBe(hashForwarded("2001:db8:1:3::1"));
});

it("falha sem a chave, sem citar o IP", () => {
  vi.stubEnv("IP_HASH_SECRET", "");

  expect(() => hashIp("203.0.113.7")).toThrow(
    expect.objectContaining({
      code: "missingEnv:IP_HASH_SECRET",
      message: "Missing environment variable: IP_HASH_SECRET",
    }),
  );
});
