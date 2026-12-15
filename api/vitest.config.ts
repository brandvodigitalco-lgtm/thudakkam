import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["src/test/globalSetup.ts"],
    // One database for the run: test files run one after another.
    fileParallelism: false,
    env: { NODE_ENV: "test", MEDIA_ROOT: "/tmp/thudakkam-api-test-media", THROTTLE_ANON_PER_MIN: "1000", THROTTLE_USER_PER_MIN: "1000", THROTTLE_AUTH_PER_MIN: "1000",
      PAYMENT_PROVIDER: "sandbox", PAYMENTS_ALLOW_SANDBOX: "true", PAYMENT_SANDBOX_SECRET: "test-sandbox-webhook-secret" },
  },
});
