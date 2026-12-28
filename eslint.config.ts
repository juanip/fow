import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig(
  { ignores: ["dist/", "node_modules/", "coverage/"] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true }],
    },
  },
  {
    // What the browser runs can't lean on the server's runtime.
    files: ["src/web/**", "src/shared/**"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "Buffer", message: "The browser has no Buffer: use Uint8Array." },
        { name: "process", message: "The browser has no process." },
      ],
      "no-restricted-imports": ["error", { patterns: [{ regex: "^node:", message: "The browser has no Node modules." }] }],
    },
  },
);
