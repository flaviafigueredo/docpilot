import { isIP } from "node:net";

const localClient = "local";
const unknownClient = "unknown";

// Forma curta padrão de um IPv4 dentro de IPv6: ::ffff:1.2.3.4 vira ::ffff:102:304.
const mappedIpv4Pattern = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/;

// A classe URL escreve o mesmo IPv6 sempre do mesmo jeito. O %zona sai porque ela não o aceita.
function toCanonicalIpv6(ip: string): string {
  return new URL(`http://[${ip.replace(/%.*$/, "")}]`).hostname.slice(1, -1);
}

function toIpv4(highGroup: string, lowGroup: string): string {
  return [highGroup, lowGroup]
    .map((group) => parseInt(group, 16))
    .flatMap((value) => [value >> 8, value & 255])
    .join(".");
}

function toIpv6Prefix(canonicalIp: string): string {
  const [head, tail = ""] = canonicalIp.split("::");
  const headGroups = head.split(":").filter(Boolean);
  const tailGroups = tail.split(":").filter(Boolean);
  const zeros = Array<string>(8 - headGroups.length - tailGroups.length).fill("0");
  return `${[...headGroups, ...zeros, ...tailGroups].slice(0, 4).join(":")}::/64`;
}

// Um visitante com IPv6 costuma receber um bloco /64 inteiro, e trocar de endereço dentro dele zeraria o limite.
function normalizeIp(ip: string): string {
  const version = isIP(ip);
  if (version === 0) {
    return unknownClient;
  }
  if (version === 4) {
    return ip;
  }
  const canonicalIp = toCanonicalIpv6(ip);
  const mappedIpv4 = mappedIpv4Pattern.exec(canonicalIp);
  return mappedIpv4 ? toIpv4(mappedIpv4[1], mappedIpv4[2]) : toIpv6Prefix(canonicalIp);
}

// Identifica o visitante, como readClientIp(headers) => "203.0.113.7" ou "2001:db8:1:2::/64".
// O cabeçalho só vale na Vercel, que o sobrescreve. Fora dela, qualquer pessoa poderia inventar o valor.
export function readClientIp(headers: Pick<Headers, "get">): string {
  if (!process.env.VERCEL) {
    return localClient;
  }
  const [firstIp] = (headers.get("x-forwarded-for") ?? "").split(",");
  return normalizeIp(firstIp.trim());
}
