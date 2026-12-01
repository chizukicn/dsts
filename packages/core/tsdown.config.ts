import { defineConfig } from "tsdown";
import { buildOptions } from "../../tsdown.config";

export default defineConfig({ ...buildOptions, entry: { index: "src/index.ts" } });
