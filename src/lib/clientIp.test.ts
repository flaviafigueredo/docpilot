import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readClientIp } from "./clientIp";

function readFrom(forwardedFor: string): string {
  return readClientIp(new Headers({ "x-forwarded-for": forwardedFor }));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

it("ignora o cabeçalho fora da Vercel", () => {
  vi.stubEnv("VERCEL", undefined);

  expect(readFrom("203.0.113.7")).toBe("local");
});

describe("na Vercel", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL", "1");
  });

  it.each([
    ["IPv4", "203.0.113.7", "203.0.113.7"],
    ["lista de IPs", "203.0.113.7, 198.51.100.1", "203.0.113.7"],
    ["IPv4 dentro de IPv6", "::ffff:1.2.3.4", "1.2.3.4"],
    ["IPv4 dentro de IPv6, em hexadecimal", "0:0:0:0:0:FFFF:0102:0304", "1.2.3.4"],
    ["IPv6 completo", "2001:0DB8:0001:0002:0003:0004:0005:0006", "2001:db8:1:2::/64"],
    ["IPv6 abreviado", "2001:db8:1:2::9", "2001:db8:1:2::/64"],
    ["IPv6 com zeros no prefixo", "2001:db8::1", "2001:db8:0:0::/64"],
    ["IPv6 com zona", "fe80::1%eth0", "fe80:0:0:0::/64"],
    ["IPv6 só com o final", "::1", "0:0:0:0::/64"],
    ["texto que não é IP", "not-an-ip", "unknown"],
    ["cabeçalho vazio", "", "unknown"],
  ])("trata %s", (_label, forwardedFor, expected) => {
    expect(readFrom(forwardedFor)).toBe(expected);
  });

  it("usa unknown quando o cabeçalho não existe", () => {
    expect(readClientIp(new Headers())).toBe("unknown");
  });
});
