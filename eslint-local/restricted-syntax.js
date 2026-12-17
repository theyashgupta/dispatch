import { builtinRules } from "eslint/use-at-your-own-risk";

export default {
  meta: { name: "syntax" },
  rules: {
    "restricted-syntax": builtinRules.get("no-restricted-syntax"),
    "design-restricted-syntax": builtinRules.get("no-restricted-syntax"),
    "status-restricted-syntax": builtinRules.get("no-restricted-syntax"),
    "repository-restricted-syntax": builtinRules.get("no-restricted-syntax"),
    "column-restricted-syntax": builtinRules.get("no-restricted-syntax"),
  },
};
