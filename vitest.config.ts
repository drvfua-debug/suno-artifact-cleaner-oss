import type { ViteUserConfigExport } from "vitest/config";
import { fileURLToPath } from "node:url";

export default {
  test: {
    environment: "node",
    include: ["src/tests/**/*.test.ts"]
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url))
    }
  }
} satisfies ViteUserConfigExport;
