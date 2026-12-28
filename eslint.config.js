import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "**/coverage/**", "**/.lemmascript/**", "apps/steward/public/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ["**/*.{js,mjs,cjs}"], languageOptions: { globals: globals.node } },
  { files: ["apps/steward/web/**/*.{ts,tsx}"], languageOptions: { globals: { ...globals.browser, ...globals.serviceworker } } },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_" },
      ],
    },
  },
  {
    // The policy package must stay pure and inside the LemmaScript-verifiable subset (design D4).
    files: ["packages/policy/src/**/*.ts"],
    ignores: ["packages/policy/src/**/*.test.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "Date", message: "Pass the clock in as `now`." },
        { name: "Math", message: "No randomness or floating-point helpers in policy." },
        { name: "process", message: "No environment access in policy." },
        { name: "globalThis", message: "No ambient state in policy." },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "ClassDeclaration, ClassExpression", message: "No classes in policy (not verifiable on all backends)." },
        { selector: "ThrowStatement", message: "No exceptions in policy: return a Decision." },
        { selector: "TryStatement", message: "No exceptions in policy." },
        { selector: "ImportDeclaration", message: "Policy has no dependencies." },
        { selector: "AwaitExpression, FunctionDeclaration[async=true], ArrowFunctionExpression[async=true]", message: "Policy is synchronous." },
        { selector: "NewExpression", message: "No object construction in policy." },
      ],
    },
  },
);
