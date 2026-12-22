import { defineConfig } from "vitest/config";

// TEST_DATABASE_URL may live in .env; variables already set (e.g. in CI) win.
try {
  process.loadEnvFile(".env");
} catch {
  /* no .env file */
}

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Each integration test creates and migrates its own SQL Server database.
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
