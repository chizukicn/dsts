# Agent guidelines

## What this file is for

Keep this file short.

Use it for repo-specific rules, workspace conventions, and pointers to deeper docs.
Do **not** turn it into a second API manual — prefer `README.md` / `README.zh-CN.md`.

## Repository layout

- `packages/core` — `@dsts/core`: signatures, modules, adapters, LM protocol, OpenAI-compatible client
- `packages/openai` / `packages/anthropic` / `packages/ai-sdk` — provider bridges → `@dsts/core`
- `packages/observability` — MLflow / Langfuse / OTLP exporters → `@dsts/core`
- `examples/` — runnable scripts (`pnpm exec tsx --env-file=.env.local examples/…`)
- `playground/` — Next.js demo app

Dependency direction is one-way: bridges and observability depend on `@dsts/core`; core must not import them.

## Conceptual model (DSPy-shaped)

dsts mirrors DSPy’s programming model, not its global settings:

| Layer | Role |
| --- | --- |
| Signature | Task I/O contract (Zod / Standard Schema / `schema` / string shorthand) |
| Module | Composable program (`Predict`, `ReAct`, `ChainOfThought`, `defineModule`) |
| Adapter | Signature ↔ LM messages (`JSONAdapter`, `ChatAdapter`) |
| LM | Provider-facing generate/stream surface |
| Context | Per-call `lm` / `adapter` / `demos` / `callbacks` / `abortSignal` / usage |

Prefer **explicit `Context`** over DSPy-style global `configure` / `settings`. Intentional non-goals include teleprompt, retrieve, and module serialization.

Inspired by DSPy and [Ax](https://github.com/ax-llm/ax); stay closer to DSPy’s layering than Ax’s fat-core / flat `Ax*` export surface.

## Architecture invariants

### Native capabilities: prototype types + adapters

Anything that maps to a provider-native API (for example `ToolCalls`, `Tools`, `Reasoning`, `Image`, `History`) must follow the same pattern:

1. **Prototype type** — declare it as a signature field type (`defineType` / `defineClassType` / schema field), so modules see typed values only.
2. **Adapter** — inspects **field types** on the active signature (not field names, not module-specific protocols). For each prototype type: use the provider-native API when the LM supports it; otherwise treat the field as an ordinary signature field and use the adapter’s normal format/parse path.

Upper layers (`Predict`, `ReAct`, other modules) must not branch on native vs text protocols, assemble provider message shapes, or call tool/reasoning/image transport helpers directly. They pass signature inputs and consume typed outputs; the adapter implements how the capability is realized.

When a module wraps a user signature (for example ReAct’s act-turn signature), **inherit the outer task input fields** and add any extra typed fields it needs (`History`, `Tools`, …). Do not invent adapter-level request/result DTOs that hard-code one module’s scenario.

### Public API surface

- Export from package entrypoints (`packages/*/src/index.ts`); do not add extra subpath exports unless there is a clear need.
- Provider bridges import shared helpers (`ToolCallStream`, `requestWithTools`, `resolveSupports`, …) from `@dsts/core`.
- Types that appear in exported declaration signatures must themselves be exported (avoid TS4023 “cannot be named”).

## Package management

Install and run tools from the **repo root** with pnpm workspaces:

```sh
pnpm install
pnpm add <package> --filter @dsts/core
```

Do not run `pnpm install` inside individual package folders.

Shared versions live in `pnpm-workspace.yaml` catalogs (`catalog:`, `catalog:tooling`, `catalog:llm`, `catalog:otel`, `catalog:react`, `catalog:ui`). Prefer `catalog:` / `catalog:<name>` in package.json over hard-coded ranges; keep `workspace:` for internal packages.

## Development commands

```sh
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm playground
```

CI (`.github/workflows/ci.yml`) runs `lint` → `typecheck` → `test` → `build`.

## Important constraints

- Node.js `>= 22.18`; package manager is `pnpm@12` (`packageManager` in root `package.json`)
- ESM only (`"type": "module"`)
- Keep `@dsts/core` free of heavy optional SDKs; put OpenAI / Anthropic / AI SDK bridges in their packages
- Prefer Zod / Standard Schema for new public schemas; string signatures are for simple fields
- Never commit API keys; use `.env.local` (gitignored)
- Do not expand into intentional non-goals (teleprompt, retrieve, module serialization, …) without an explicit decision

## Examples

- Keep examples small and top-level executable
- Prefer `@dsts/core` imports; add provider packages only when demonstrating that bridge
- Run from repo root with `pnpm exec tsx --env-file=.env.local examples/…` so `.env.local` is loaded
