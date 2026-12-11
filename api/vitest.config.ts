import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["src/test/globalSetup.ts"],
    // One database for the run: test files run one after another.
    fileParallelism: false,
    env: { NODE_ENV: "test" },
  },
});
