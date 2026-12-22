import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 20000,
    // A shared server PostgreSQL is reset per test, so files must not run concurrently against it.
    fileParallelism: !process.env.TEST_DATABASE_URL,
  },
});
