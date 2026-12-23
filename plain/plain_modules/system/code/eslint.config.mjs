import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

// TypeScript checks types and unused names; Prettier owns layout. Lint mistakes those checks miss.
export default defineConfig(
  {
    files: ["src/**/*.ts", "tests/**/*.{ts,mts}", "vitest*.config.ts", "scripts/*.{ts,mjs}", "*.config.mjs"],
    languageOptions: { parser: tseslint.parser },
    rules: {
      "no-async-promise-executor": "error",
      "no-constant-binary-expression": "error",
      "no-cond-assign": "error",
      "no-dupe-else-if": "error",
      "no-dupe-keys": "error",
      "no-duplicate-imports": "error",
      "no-self-assign": "error",
      "no-unreachable": "error",
      "no-unsafe-finally": "error",
      "no-unsafe-optional-chaining": "error",
    },
  },
  {
    // The .mts consumers resolve against the tarball only, in test:package.
    files: ["src/**/*.ts", "tests/**/*.ts", "scripts/*.ts", "vitest*.config.ts"],
    languageOptions: { parserOptions: { project: "./tsconfig.tests.json", tsconfigRootDir: import.meta.dirname } },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/ban-ts-comment": "error",
      "@typescript-eslint/no-confusing-non-null-assertion": "error",
      "@typescript-eslint/no-extra-non-null-assertion": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-for-in-array": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-non-null-asserted-optional-chain": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-unsafe-declaration-merging": "error",
      "@typescript-eslint/no-unsafe-unary-minus": "error",
      "@typescript-eslint/restrict-plus-operands": "error",
    },
  },
);
