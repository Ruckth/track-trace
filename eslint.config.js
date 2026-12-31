import { defineConfig, globalIgnores } from "eslint/config";
import tsParser from "@typescript-eslint/parser";
import reactHooks from "eslint-plugin-react-hooks";
import noClockInQueries from "./scripts/lint/no-clock-in-queries.mjs";

export default defineConfig([
  globalIgnores(["src/**/*.d.ts", "src/components/ui/**", "src/components/reui/**", "convex/_generated/**"]),
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { parser: tsParser },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    files: ["convex/**/*.ts"],
    languageOptions: { parser: tsParser },
    // An exception whose read is gone has to go too, so the list of them only gets shorter.
    linterOptions: { reportUnusedDisableDirectives: "error" },
    plugins: { local: { rules: { "no-clock-in-queries": noClockInQueries } } },
    rules: { "local/no-clock-in-queries": "error" },
  },
]);
