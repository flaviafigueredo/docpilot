import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { anyRequestId, readLoggedEvents, silenceConsole } from "./consoleCapture";
import { createRequestId, describeError, logEvent } from "./logEvent";
import { readEnv } from "./vectorStore";

beforeEach(silenceConsole);
afterEach(() => vi.unstubAllEnvs());

it.each(["DATABASE_URL", "GEMINI_API_KEY"])("registra só missingEnv:%s quando a variável falta", (name) => {
  vi.stubEnv(name, "");
  try {
    readEnv(name);
  } catch (error) {
    logEvent("uploadFailed", { requestId: createRequestId(), ...describeError(error) });
  }

  expect(readLoggedEvents()).toEqual([
    { event: "uploadFailed", requestId: anyRequestId, errorName: "CodedError", errorCode: `missingEnv:${name}` },
  ]);
});
