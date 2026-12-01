import { defineConfig } from "tsdown";
import { buildOptions } from "../../tsdown.config";

export default defineConfig({ ...buildOptions, entry: ["src/index.ts"] });
