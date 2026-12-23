import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readUsageLimits } from "./usageLimits";

const names = ["UPLOAD_LIMIT_PER_IP", "UPLOAD_LIMIT_GLOBAL", "QUESTION_LIMIT_PER_IP", "QUESTION_LIMIT_GLOBAL"];
const defaultLimits = { upload: { ip: 2, global: 10 }, question: { ip: 10, global: 50 } };

beforeEach(() => names.forEach((name) => vi.stubEnv(name, undefined)));
afterEach(() => {
  vi.unstubAllEnvs();
});

it("usa os valores do PRD quando as variáveis não existem", () => {
  expect(readUsageLimits()).toEqual(defaultLimits);
});

it("usa cada variável no limite certo", () => {
  names.forEach((name, index) => vi.stubEnv(name, String(101 + index)));

  expect(readUsageLimits()).toEqual({ upload: { ip: 101, global: 102 }, question: { ip: 103, global: 104 } });
});

it.each([0, 10000])("aceita %i, o menor e o maior valor permitidos", (limit) => {
  names.forEach((name) => vi.stubEnv(name, String(limit)));

  expect(readUsageLimits()).toEqual({ upload: { ip: limit, global: limit }, question: { ip: limit, global: limit } });
});

it.each(["", " ", "-1", "1.5", "abc", "10abc", "1e3", "Infinity", "10001"])(
  "volta para o padrão quando o valor é %j",
  (value) => {
    names.forEach((name) => vi.stubEnv(name, value));

    expect(readUsageLimits()).toEqual(defaultLimits);
  },
);
