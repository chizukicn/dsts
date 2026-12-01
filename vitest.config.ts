import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: {
    include: ["packages/*/tests/**/*.test.ts"],
    environment: "node"
  },
  resolve: {
    alias: {
      "@dsts/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
      "@dsts/observability": fileURLToPath(new URL("./packages/observability/src/index.ts", import.meta.url))
    }
  }
});
