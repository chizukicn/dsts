import curev from "@curev/eslint-config";

export default curev({
  ignores: [
    ".codegraph/**",
    "dist/**",
    "playground/.next/**"
  ]
});
