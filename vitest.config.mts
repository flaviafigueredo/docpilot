import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Testes ficam ao lado do código que testam, com final .test.ts.
    include: ["src/**/*.test.ts"],
  },
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
});
