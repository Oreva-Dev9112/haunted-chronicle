# Structure

## Directory layout

```
src/
  core/      pure, isomorphic logic (no I/O, no clock)
  server/    Node only: scanner, test runner, HTTP API, story store, server.json
  mcp/       MCP stdio server, a thin HTTP client of the village server
  cli/       bin entry and subcommands
  web/       Village browser app (React + R3F)
  demo/      hosted demo, reuses src/web/ui/VillageApp.tsx
tests/       Vitest tests, mirrors the src areas
public/models/kit.glb    model kit served at /models/kit.glb
reference/               look and behaviour references (ideas only, not imported)
scripts/                 ensure-build.mjs (e2e), check-demo-base.mjs (check:demo)
docs/                    screenshots for the README
.kiro/                   specs, steering, and the hook and MCP config written by `init`
.github/workflows/ci.yml CI
vercel.json              hosted demo build and headers
```

Build outputs go to `dist/` (`dist/cli.js`, `dist/web`, `dist/demo`). Config files live in the package root. `.haunted/` is the tool's own output (`state.json`, `server.json`, `test-results.json`) and is gitignored.

## What is in each area

- `src/core/`: `types`, `world` (derive the world state), `snapshot`, `layout`, `hash` (seeds, citizen names), `sickness`, `tasks`, `secrets`, `events`, `chronicle` (templates), `problems`, `view` (`cozyView`, `cursedView`), `details` (hover card text), `lifetime`, `persisted` (saved story), `finished`, `api`, `server-info`, `recording`, `recording-diff`, `kit`, `scenery`, `cursed-scene`.
- `src/server/`: `start`, `http` (REST, SSE, `/api/focus`, `/api/finish`), `story-store`, `haunted-dir`, `server-info`, `token`, `file-facts`; `scanner/` (`walk`, `gitignore`, `imports`, `tasks`, `secrets`, `test-results`, `watch`); `test-runner/` (`scheduler`, `runner`).
- `src/mcp/`: `index`, `client`, `tools`, `prompt`.
- `src/cli/`: `index`, `args`, `start`, `mcp`, `hook`, `record` (`record-frames`), `config`, `init` (`init-merge`).
- `src/web/`:
  - `scene/`: the 3D village (`VillageScene`, `Houses`, `Citizen`, `Graveyard`, `DeathScene`, `ChroniclerOrb` with `orbDirector`, `Rain`, `GroundFog`, `StormFx`, `Sky`, `PostFx`, `Scenery`, `walking`, `camera/DirectorMode`, `AdaptiveQuality`, `Warmup`).
  - `ui/`: `VillageApp`, `LiveVillage`, `IntroOverlay`, `JinxOverlay`, `StatsCard`, `ChroniclePanel`, `CitizenCard`, `GraveCards`, `Toggles` (with Settings), `FinishButton`, `FinishedBanner`, `theme`.
  - `state/`: `useWorldStream`, `worldFeed`, `viewMode`, `quality`, `reducedMotion`, `intro`, `jinx`, `storm`, `orbCommands`, `cameraFocus`, `rainOverride`.
  - `audio/storm.ts`: synthesized thunder, wind, rain and bell.
- `src/demo/`: `DemoApp`, `main`, `recordingPlayer`, `recording.json`, `README.md`.
- `tests/`: `core/`, `server/`, `mcp/`, `cli/`, `web/`, `demo/`, `e2e/` (own Vitest project), `visual/CHECKLIST.md`, plus `smoke.test.ts` and `core-purity.test.ts`.

## Who may import what

| Area | May import |
| --- | --- |
| `src/core` | `src/core` only (plus type-only or pure packages) |
| `src/server` | `src/core` |
| `src/mcp` | `src/core` |
| `src/cli` | `src/core`; `server/start` and `mcp/index` as entry points only |
| `src/web` | `src/core` via `@core/*` |
| `src/demo` | `src/core` and the shared `src/web` components (`ui/VillageApp.tsx`, `ui/theme`) |
| `tests` | anything under test |

`server`, `mcp`, `cli`, `web`, and `demo` do not import one another, except the two exceptions above (CLI entry points, demo reusing web components). Only the village server owns the Scanner and World_State. The MCP server, hook, and `record` talk to it over loopback HTTP. Web scene code reads only the `VillageViewModel` from `cozyView` or `cursedView`, never `WorldState` directly.

## Core purity rule

`src/core` must not:

- import `node:*`, a bare Node builtin (`fs`, `path`, `child_process`, ...), `react`, `three`, or `@react-three/*`
- use `Date.now`, `new Date(`, `performance.now`, `Math.random`, or `process.`

Time comes in as `ctx.nowMs`. Core is deterministic: equal inputs give equal outputs. `tests/core-purity.test.ts` alone enforces this. ESLint is skipped because `@typescript-eslint` does not support TypeScript 7 yet.

## Test file naming

- Property tests: `tests/<area>/pNN-<kebab-name>.test.ts`, where `NN` is the design property number, for example `tests/core/p05-sickness.test.ts`, `tests/server/p22-scheduler.test.ts`. One property per file.
- Look-and-feel and other unit tests: `tests/<area>/<subject>.test.ts` (for example `tests/core/look-island.test.ts`, `tests/web/storm.test.ts`). Component tests use `.test.tsx` and `jsdom`.
- Each property test uses fast-check with at least 100 runs and carries `// Feature: haunted-chronicle, Property {n}: {property text}` and a `**Validates: Requirements ...**` note.
- `npm test` runs the unit project (everything except `tests/e2e`). `npm run test:e2e` runs `tests/e2e` only.
