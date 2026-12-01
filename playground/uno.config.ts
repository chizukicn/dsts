import { defineConfig, presetWind4 } from "unocss";
import presetAnimations from "unocss-preset-animations";
import { presetShadcn } from "unocss-preset-shadcn";

export default defineConfig({
  presets: [
    presetWind4({
      preflights: {
        reset: true
      }
    }),
    // preset-animations / preset-shadcn theme generics don't line up with wind4.
    presetAnimations() as never,
    presetShadcn({
      color: "neutral",
      radius: 0.5
    }) as never
  ],
  content: {
    filesystem: [
      "./app/**/*.{ts,tsx}",
      "./components/**/*.{ts,tsx}",
      "./lib/**/*.{ts,tsx}"
    ]
  }
});
