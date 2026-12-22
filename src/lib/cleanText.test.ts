import { expect, it } from "vitest";
import { cleanText } from "./cleanText";

it.each([
  ["  um\r\n\n dois\ttrês  ", "um dois três"],
  ["Te\0xto", "Texto"],
  ["um \0 dois", "um dois"],
  ["\0 \n\0", ""],
])("limpa %j", (text, expected) => {
  expect(cleanText(text)).toBe(expected);
});
