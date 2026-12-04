# Implementation Plan: Haunted Chronicle

## Overview

The design uses TypeScript throughout, so all tasks use TypeScript. The order follows the main loop: scaffold, Scanner, pure World_Engine, a minimal server plus Village (cozy view, concealment, JINX/Reveal), a Look and feel pass (task 9), sickness and healing visuals, automatic test runs, Chronicle, HTTP API plus hook plus MCP, the `init` command, finish gate, then recording/demo, Vercel demo hosting, Director_Mode, Reduced_Motion, intro buttons, an automated end-to-end test, steering files, and the README. Test files for each property live in their own file under `tests/` so they can be written in parallel. Sub-tasks marked `*` are optional tests.

## Tasks

- [x] 1. Project scaffold
  - [x] 1.1 Create the single npm package and build configuration
    - Create `package.json` (name `haunted-chronicle`, `type: module`, bin `haunted-chronicle` to `dist/cli.js`, `files`, scripts `build:node`, `build:web`, `build:demo`, `build`, `test`, `lint`, `prepare`), `tsconfig.json` (alias `@core/*`), `tsup.config.ts`, `vite.config.web.ts`, `vite.config.demo.ts`, `vitest.config.ts` with the same alias
    - Create `src/cli/index.ts` with a shebang and a subcommand dispatcher (`start`, `mcp`, `hook`, `record`, `config`) that lazily imports each handler, with stub handlers that print "not implemented"
    - Keep runtime `dependencies` to the MCP SDK, chokidar, es-module-lexer, ignore; React, R3F, three, Vite, tsup, vitest, fast-check as devDependencies
    - Add a trivial Vitest test and confirm `npm test` and `npm run build:node` pass
    - _Requirements: 1.1, 1.5_

  - [x] 1.2 Create core purity enforcement
    - Create `src/core/types.ts` with the data model types from the design
    - Add `tests/core-purity.test.ts` that scans `src/core` and fails on `node:*` or Node builtin imports, `react`, `three`, `@react-three/*`, `Date.now`, `new Date(`, `performance.now`, `Math.random`, `process.`
    - ESLint overrides skipped: `@typescript-eslint` does not support TypeScript 7 yet, so `tests/core-purity.test.ts` is the only enforcement
    - _Requirements: 5.2, 21.9_

  - [x] 1.3 Test config and steering touch-ups
    - In `vitest.config.ts`, also include `src/**/*.test.tsx` and `tests/**/*.test.tsx`, then run `npm test` and confirm it still passes
    - In `.kiro/steering/tech.md`, add the planned `init` subcommand to the subcommand list (`start`, `mcp`, `hook`, `record`, `config`, `init`)
    - _Requirements: 1.1_

  - [x] 1.4 Remove ESLint mentions from docs
    - Update `.kiro/specs/haunted-chronicle/design.md` (Core purity section), `.kiro/steering/tech.md` and `.kiro/steering/structure.md` to say core purity is enforced by `tests/core-purity.test.ts` only, with ESLint skipped because `@typescript-eslint` does not support TypeScript 7 yet
    - Confirm no remaining ESLint override claims with a search of `.kiro`
    - _Requirements: 5.2, 21.9_

- [x] 2. Snapshot codec
  - [x] 2.1 Implement `src/core/snapshot.ts`
    - Export `Snapshot` and `printSnapshot` (canonical, key-sorted JSON) and `parseSnapshot` returning `{ error }` that names the invalid field and never throws
    - _Requirements: 20.1, 20.2, 20.4_

  - [x] 2.2 Write property test for Snapshot round trip
    - Create `tests/core/p15-snapshot-roundtrip.test.ts`
    - **Property 15: Snapshot round trip**
    - **Validates: Requirements 20.3**

  - [x] 2.3 Write property test for invalid input handling
    - Create `tests/core/p17-invalid-json.test.ts`
    - **Property 17: Invalid Snapshot JSON never throws**
    - **Validates: Requirements 20.4, 10.15**

- [x] 3. Scanner
  - [x] 3.1 Implement file walk and ignore rules
    - Create `src/server/scanner/walk.ts` and `gitignore.ts`: respect `.gitignore`, `.git`, `node_modules`, `.haunted`; sort paths; cap at 300 with `omittedFileCount`; group by parent folder
    - Produce identical Snapshots regardless of listing order; create no Citizens, Tasks, or findings from `.haunted`
    - _Requirements: 2.1, 2.2, 2.4, 2.5, 2.6, 2.7_

  - [x] 3.2 Implement import graph extraction
    - Create `src/server/scanner/imports.ts` using `es-module-lexer` for static imports and re-exports of `.js/.jsx/.ts/.tsx`
    - Resolve relative specifiers to File_Nodes, drop unresolved edges, keep unparseable files with no edges, sort edges
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

  - [x] 3.3 Implement spec task extraction
    - Create `src/server/scanner/tasks.ts`: parse `.kiro/specs/*/tasks.md` checkbox lines into `{ specName, line, text, done }`
    - _Requirements: 9.1_

  - [x] 3.4 Implement secret detection
    - Create `src/core/secrets.ts` (pure patterns: API key, private key header, token assignment) and use it from the Scanner; skip binary files and files over 1 MB; store only pattern name, path, and line
    - _Requirements: 11.1, 11.2, 11.5_

  - [x] 3.5 Implement test results reader
    - Create `src/server/scanner/test-results.ts`: read `.haunted/test-results.json` (Vitest JSON) into `TestFailure[]` with stack frames; treat missing or invalid JSON as no results; discard failures naming unknown Test_Files
    - _Requirements: 10.1, 10.15, 10.16_

  - [x] 3.6 Implement watching and Snapshot publishing
    - Create `src/server/scanner/watch.ts` with chokidar, debounced so an updated Snapshot is published within 1 second of file, `tasks.md`, or test report changes
    - Expose `scanProject(root)` and `watchProject(root, onSnapshot)`
    - _Requirements: 2.3, 9.8, 10.2_

  - [x]* 3.7 Write property test for import extraction
    - Create `tests/server/p19-imports.test.ts`
    - **Property 19: Import edge extraction correctness**
    - **Validates: Requirements 3.2, 3.3, 3.5**

  - [x]* 3.8 Write property test for secret redaction
    - Create `tests/core/p18-secret-redaction.test.ts`
    - **Property 18: Secret value redaction**
    - **Validates: Requirements 11.2**

  - [x]* 3.9 Write unit tests for the Scanner
    - Create `tests/server/scanner.test.ts` with a temp directory: ignore rules including `.haunted`, 300-file cap, unparseable file, task extraction, test report edge cases, update latency under 1 second
    - _Requirements: 2.2, 2.3, 2.5, 2.7, 3.4, 9.1, 10.15, 10.16_

  - [x] 3.10 Resolve path-alias imports
    - In `src/server/scanner/imports.ts`, read `compilerOptions.paths` (and `baseUrl` if present) from `tsconfig.json` or `jsconfig.json` in the project root, parsed tolerantly (comments and trailing commas allowed); if the file cannot be read or parsed, carry on with no aliases
    - Resolve specifiers matching an alias (for example `@/components/Button`, `@core/types`) to project files using the same extension and index rules as relative imports; bare package imports such as `react` still give no edge; an alias pointing to a missing file gives no edge
    - Keep edges sorted and keep working when there is no tsconfig
    - Add unit tests: `@/*` mapped to `./src/*`, `@core/*` mapped to `src/core/*`, a tsconfig with comments, no tsconfig, and an alias to a file that does not exist
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

- [x] 4. Checkpoint - Scanner complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. World_Engine core
  - [x] 5.1 Implement hash and citizen appearance
    - Create `src/core/hash.ts` (FNV-1a `citizenSeed`) and derive name, face variant, house model, house colour from the seed only
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_

  - [x] 5.2 Implement deterministic layout
    - Create `src/core/layout.ts`: Castle at centre, district anchors by folder-path hash, BFS flood fill in fixed sort order, skip Tombstone tiles, replay previous tiles and place only new paths
    - _Requirements: 5.1, 5.3, 5.4, 5.5, 5.6, 24.7_

  - [x] 5.3 Implement task assignment
    - Create `src/core/tasks.ts`: longest-path-first substring match, multiple Districts allowed, Castle when no existing path matches, ignore non-existent paths
    - _Requirements: 9.2, 9.3, 9.4, 9.7_

  - [x] 5.4 Implement sickness
    - Create `src/core/sickness.ts`: Sickness_Source selection from stack frames (skip `node_modules`, outside Project, Test_File, unknown paths), one-hop import fallback, failing Test_Files sick, reverse-BFS spread with a visited set, record failure location
    - _Requirements: 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 12.1_

  - [x] 5.5 Implement `deriveWorldState`
    - Create `src/core/world.ts`: citizens, districts, castle, dark/sick/freed flags, gravestones, Tombstone set carried from `previous`, `everSeenPaths`, `omittedFileCount`; `EngineCtx { nowMs }` injected, never read from a clock
    - Carry forward `phase`, `jinxSeq`, `finished`, `nextSeq`
    - _Requirements: 5.2, 9.5, 9.6, 12.1, 12.3, 12.5, 12.6, 21.1, 21.2, 21.3, 21.4, 21.7_

  - [x] 5.6 Implement `applyPromptSignal`
    - In `src/core/world.ts`: move `cozy` to `cursed` once, set `jinxSeq` to the `first_prompt` event seq, no-op when already cursed
    - _Requirements: 8.4, 8.7, 8.9_

  - [x] 5.16 Fix district layout
    - In `src/core/layout.ts`, give every folder its own anchor, spaced evenly around the Castle by its position in the sorted folder list (no hash collisions); the ring radius grows with the number of files so 300 files still fit
    - Grow all districts together (round-robin, one tile per district per step from each anchor) so each district becomes one compact, connected blob; where possible leave a one-tile gap between different districts
    - Keep replaying previous tiles so existing houses never move (req 5.6), and keep the layout deterministic
    - Add unit tests: every district's tiles are connected, no two districts share an anchor, and a repeat run changes nothing
    - _Requirements: 5.1, 5.3, 5.4, 5.5, 5.6, 24.7_

  - [ ]* 5.7 Write property test for citizen identity
    - Create `tests/core/p02-identity.test.ts`
    - **Property 2: Citizen identity from path only**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4**

  - [ ]* 5.8 Write property test for determinism
    - Create `tests/core/p01-determinism.test.ts`
    - **Property 1: Determinism of World_Engine**
    - **Validates: Requirements 2.6, 5.1, 5.2**

  - [x]* 5.9 Write property test for layout validity
    - Create `tests/core/p03-layout-validity.test.ts`
    - **Property 3: Layout validity**
    - **Validates: Requirements 5.3, 5.4, 24.7**

  - [x]* 5.10 Write property test for layout stability
    - Create `tests/core/p04-layout-stability.test.ts`
    - **Property 4: Layout stability under addition**
    - **Validates: Requirements 5.6**

  - [ ]* 5.11 Write property test for task assignment
    - Create `tests/core/p08-task-assignment.test.ts`
    - **Property 8: Task assignment correctness**
    - **Validates: Requirements 9.2, 9.3, 9.4, 9.7**

  - [x]* 5.12 Write property test for sickness against a reference model
    - Create `tests/core/p05-sickness.test.ts` with cyclic graphs and frames in `node_modules`, the Test_File, or outside the Snapshot
    - **Property 5: Sickness source and spread equals the reference model**
    - **Validates: Requirements 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10**

  - [ ]* 5.13 Write property test for healing
    - Create `tests/core/p06-healing.test.ts`
    - **Property 6: Healing is the inverse of sickening**
    - **Validates: Requirements 12.1, 12.8**

  - [ ]* 5.14 Write property test for Freed District
    - Create `tests/core/p09-freed.test.ts`
    - **Property 9: Freed District iff fully clean**
    - **Validates: Requirements 12.3, 12.5**

  - [x]* 5.15 Write property test for JINX once
    - Create `tests/core/p14-jinx-once.test.ts`
    - **Property 14: JINX happens exactly once**
    - **Validates: Requirements 8.4, 8.7**

- [x] 6. Checkpoint - World_Engine complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Village: minimal server, cozy view, concealment, JINX and Reveal
  - [x] 7.1 Implement view projections
    - Create `src/core/view.ts` with pure `cozyView(ws)` and `cursedView(ws)` returning a `VillageViewModel`
    - Cozy: happy faces, no red tint, gravestones, tombstones, lanterns, dark or glow styling, Chronicle, and a stats card of only project name, file count, district count
    - Cursed: full truth, Chronicle entries filtered to `seq >= jinxSeq` and none when `jinxSeq` is null, Freed count on the stats card
    - _Requirements: 6.8, 7.10, 7.11, 7.12, 7.13, 7.14, 7.17, 15.8_

  - [x] 7.2 Implement the minimal village server
    - Create `src/server/start.ts` and `src/server/http.ts`: bind 127.0.0.1 only, next free port when busy, print URL, serve `dist/web`, SSE `GET /api/events` (full `world` first, then updates) from Scanner to `deriveWorldState`, and `POST /api/prompt-signal`
    - Wire the `start` subcommand to `start.ts` with `--no-open`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 8.4, 8.7, 8.9_

  - [x] 7.3 Create the web app and island scene
    - Create `src/web/main.tsx`, `state/useWorldStream.ts`, `scene/VillageScene.tsx`: hex island with `InstancedMesh` per model index from `/models/kit.glb` (basic home models from `houseModel` only, Castle at centre, Districts adjacent and visually separate)
    - Folder-type model selection, scenery, sky, and the ink-outline and other postprocessing are done in task 9; do not implement them here
    - _Requirements: 6.1, 6.2_

  - [x] 7.4 Add faces, hover, zoom, and stats card
    - Create `scene/Citizen.tsx` (plain happy or neutral face sprite beside house; expressions and hopping come from task 9.16), hover and select tooltip with path and Citizen name, zoom in and out buttons, `ui/StatsCard.tsx` driven by the active view model
    - _Requirements: 6.3, 6.6, 6.7, 6.8_

  - [x] 7.5 Add cozy welcome, toggle, and send first prompt
    - Create `ui/IntroOverlay.tsx` (title "Welcome to <project name>", subtitle "<N> files. <N> happy little lives."), `ui/Toggles.tsx` (Cozy and Cursed `View_Mode`, client-only, defaults to Phase on load), "Send first prompt" button that calls `POST /api/prompt-signal`
    - Render only the projection selected by `View_Mode`; toggle never changes Phase or World_State; hide Chronicle and Chronicler in Cozy
    - _Requirements: 6.9, 7.1, 7.2, 7.3, 7.4, 7.15, 7.16, 8.14, 8.15, 8.16, 21.10_

  - [x] 7.6 Add JINX and Reveal
    - Detect `jinxSeq` going from null to a number, play the flash and the word JINX, then swap the active projection to `cursedView(ws)` of the current state with no history replay; set `View_Mode` to Cursed
    - Show title "Nevermerge" in the cursed Phase with Cursed view (night lighting, dark clouds, and bats come from `cursedView` through tasks 9.14 and 9.15); use the non-flashing fade path when reduced motion is on (store from task 9.7, settings control in task 21.1)
    - _Requirements: 8.5, 8.6, 8.8, 8.10, 8.11, 8.13_

  - [x] 7.7 Write property test for concealment invariance
    - Create `tests/core/p24-concealment.test.ts`
    - **Property 24: Concealment invariance**
    - **Validates: Requirements 7.10, 7.11, 7.12, 7.13, 7.14, 7.15, 7.16, 7.17, 21.9, 21.10**

  - [x] 7.8 Write property test for Reveal equals end state
    - Create `tests/core/p25-reveal.test.ts`
    - **Property 25: Reveal equals end state, independent of history**
    - **Validates: Requirements 8.10, 8.11, 8.12, 7.10, 7.11, 7.12, 15.8**

  - [x] 7.9 Write property test for Dark and Sick independence
    - Create `tests/core/p20-dark-sick.test.ts`
    - **Property 20: Dark and Sick vary independently**
    - **Validates: Requirements 9.5, 9.9, 10.13, 10.14, 12.8, 12.9**

  - [x] 7.10 Write component tests for the cozy flow
    - Create `tests/web/cozy.test.tsx` (jsdom): welcome text, toggle preview leaves Phase unchanged, Reveal swap
    - _Requirements: 7.1, 8.14, 8.15, 8.10_

- [x] 8. Checkpoint - Main loop works (scan, derive, render, JINX)
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Look and feel
  - Visual targets: `reference/look/Big3.tsx` (ideas only, write fresh code), the model index in `reference/README.md`, and the screenshots in `reference/screenshots/` (`v4-cozy.png` bright yellow hex island with clouds; `v4-cursed.png` night, red glowing sick districts, warm lantern-lit freed districts, dark clouds, castle with red-eyed Chronicler; `intro-*.png` and `film-*.png` for close-ups of red-tinted broken houses with dead-eyed, scared, and neutral faces)
  - Pure pieces live in `src/core` and are testable in Node. Visual pieces in `src/web/scene` read only the `VillageViewModel` from `cozyView` or `cursedView`, never `WorldState` directly, so concealment holds by construction
  - Task 7.3 (basic instancing), 7.4 (basic face sprite), and 7.6 (Reveal) are extended here by reference; task 10 keeps only the tint, glow, gravestone, tombstone, and dark-castle visuals

  - [x] 9.1 Implement the kit catalogue and folder-type model mapper
    - Create `src/core/kit.ts`: named constants for the kit indices in `reference/README.md` and a pure `classifyFolder(folderPath)` that maps the last path segment to a folder type (for example `tests`/`__tests__` to watchtower, `server`/`api`/`routes` to blacksmith, `scripts`/`build`/`tools` to lumber mill, `components`/`ui`/`web`/`pages` to market, `data`/`db`/`models` to tavern, `lib`/`utils`/`shared` to well, `config` to windmill, `docs` to church, anything else to homes)
    - Add pure `modelFor(folderPath, citizen)`: the lowest-seed Citizen of a District uses the landmark model of its folder type, every other Citizen uses a home model (6 to 13) chosen from the Citizen's existing seed-derived `houseModel`; the Castle always uses model 22; the result depends only on folder path and Citizen, never on file contents or sickness
    - Document the folder type to model table in a comment at the top of the file
    - This uses the existing `houseModel` value (task 5.1) as a selector inside a model set, so Citizen identity from the path is unchanged
    - _Requirements: 4.4, 6.1, 6.2_

  - [ ]* 9.2 Write property tests for the model mapper
    - Create `tests/core/look-kit.test.ts`
    - Same path and folder always give the same kit index; every index is in the catalogue; every non-landmark Citizen gets a home model; each District has at most one landmark; the Castle is always model 22
    - **Property 2: Citizen identity from path only** (extended to the mapped model)
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4**

  - [x] 9.3 Extend the view projections with look-and-feel state
    - In `src/core/view.ts` extend `VillageViewModel` with: per-citizen `expression` (`happy`, `scared`, `sick`, `praying`); per-citizen `houseState` (`normal`, `broken`, `scaffold`, `halfBuilt`); per-district `decor` (`lantern`, `jackOLantern`, `candles`, or none) for Freed Districts; `ambience` (`day` or `night`) with cloud style (`white` or `dark`); `bats` flag; `chronicler` flag (dark orb with red ring above the Castle); `deadTrees` flag
    - `cursedView` rules: expression is `sick` for a Sick Citizen, `scared` for a healthy Citizen in a Sick District, `praying` for a healthy Citizen in a Dark District, else `happy` (first match wins); houses of Sick Citizens are `broken`; in a Dark District Citizens whose seed is divisible by 3 are `scaffold` or `halfBuilt` (by seed parity); Freed Districts get decor chosen by folder-path hash; `ambience` is `night`, `bats` and `chronicler` are true, `deadTrees` is true
    - `cozyView` rules: every expression `happy`, every `houseState` `normal`, no decor, `ambience` `day`, `bats`, `chronicler`, and `deadTrees` false; the view model reads only `WorldState` fields it already has, so no new world data is needed
    - When `finished` is true both rules yield no Dark or Sick styling (requirement 13.7)
    - _Requirements: 7.10, 7.11, 7.12, 7.13, 7.14, 7.17, 9.5, 10.12, 10.13, 10.14, 12.4, 13.7_

  - [ ]* 9.4 Write property and unit tests for the extended view model
    - Create `tests/core/look-view.test.ts`
    - For all World_States, `cozyView` has only `happy` expressions, only `normal` houses, no decor, `day`, and no bats or orb; `cursedView` expression priority is sick, scared, praying, happy; broken houses belong only to Sick Citizens; scaffold and half-built houses only appear in Dark Districts; decor only in Freed Districts
    - **Property 24: Concealment invariance** (extended to the new fields)
    - **Property 25: Reveal equals end state, independent of history** (extended to the new fields)
    - **Validates: Requirements 7.10, 7.11, 7.12, 7.13, 7.14, 7.17, 8.10, 8.11, 8.12**

  - [x] 9.5 Implement deterministic scenery placement
    - Create `src/core/scenery.ts`: pure `deriveScenery(layout, tombstones)` returning tree, hill, rock, and fence placements on free tiles around the Districts (models 3, 4, 5, 27 to 30, 33, 34, dead variants 35 and 36), and a water ring of water tiles (model 1) around the outside of all land
    - Placement is seeded by folder-path hash and tile coordinates only, uses tiles not claimed by houses, the Castle, or Tombstones, never changes any house tile (layout stability, Property 4, stays intact), and ignores Phase and View_Mode; the view model flag `deadTrees` selects the dead variants at render time
    - _Requirements: 5.2, 5.3, 5.4, 5.6, 6.1_
    - Tighter layout: district anchors sit closer to the castle so districts cluster around it with 1-2 tile gaps; the island (water ring) radius is the farthest house plus 2 tiles; scenery fills the remaining free tiles. Keep layout validity, stability under addition, and order independence (Properties 3, 4) intact and update existing layout tests if the numbers change

  - [ ]* 9.6 Write property tests for scenery
    - Create `tests/core/look-scenery.test.ts`
    - Scenery never shares a tile with a house, the Castle, or a Tombstone; the water ring surrounds all land and no land tile is water; output is equal for shuffled Snapshot arrays; adding a file never moves existing houses
    - **Property 3: Layout validity** (extended to scenery)
    - **Property 4: Layout stability under addition** (extended to scenery)
    - **Validates: Requirements 5.3, 5.4, 5.6, 24.7**

  - [x] 9.7 Create the minimal Reduced_Motion store
    - Create `src/web/state/reducedMotion.ts`: a small store with a `useReducedMotion()` hook and a setter; default from `prefers-reduced-motion`; look-and-feel components read it
    - Task 21.1 extends this same file with persistence and the settings control instead of creating it
    - _Requirements: 18.1, 18.2_

  - [x] 9.8 Implement the render quality controller
    - Create `src/web/state/quality.ts`: pure `nextQuality(current, fpsSamples, fileCount, nowMs)` over tiers `high`, `medium`, `low`, `off` (postprocessing and effects), downgrading when the average of recent frame rates stays under 30 for 2 seconds, upgrading only after 10 seconds above 50, never upgrading past a manual cap, starting at `low` when `fileCount` is above 150; plus `qualityFlags(tier)` naming which effects are on (SSAO, bloom, tilt-shift, grain, vignette, outline mode `post` or `hull`)
    - Expose a `?quality=` URL override and a small quality switch in `ui/Toggles.tsx`
    - _Requirements: 6.5_

  - [ ]* 9.9 Write unit tests for the quality controller
    - Create `tests/web/quality.test.ts`: downgrade after sustained low frame rate, no flapping, manual cap respected, 300-file start tier
    - _Requirements: 6.5_

  - [x] 9.10 Render houses and landmarks from the kit mapping
    - Create `src/web/scene/Houses.tsx`: one `InstancedMesh` per kit index using `modelFor` from task 9.1 (replaces the home-only mapping of task 7.3), Castle at the centre; load the kit once through a shared `GLTFLoader` helper
    - _Requirements: 6.1, 6.2_

  - [x] 9.11 Render scaffolding and broken houses
    - Create `src/web/scene/HouseStates.tsx`: swap a house to scaffolding (model 23), half-built (models 24 or 25), or destroyed building (model 26) according to `houseState` in the view model; red tint stays in task 10.1
    - _Requirements: 9.5, 10.12, 10.13_

  - [x] 9.12 Render lanterns and jack-o'-lanterns in Freed Districts
    - Create `src/web/scene/FreedDecor.tsx`: lantern (42), jack-o'-lantern (43), and candles (44) instances with a warm point glow per Freed District according to `decor`; this replaces the lantern item in task 10.1
    - _Requirements: 12.3, 12.4_

  - [x] 9.13 Render trees, hills, rocks, fences, and the water ring
    - Create `src/web/scene/Scenery.tsx`: instanced scenery from `deriveScenery` and a gently moving water ring; dead trees when `deadTrees` is true; water motion is static when reduced motion is on
    - _Requirements: 6.1, 18.1_

  - [x] 9.14 Add sky, lighting, and drifting clouds
    - Create `src/web/scene/Sky.tsx`: bright yellow-lit day for `ambience: 'day'`, night lighting with dark clouds for `'night'`, cloud models 31 and 32 drifting slowly; with reduced motion the clouds are static and no light changes flash
    - _Requirements: 7.10, 8.5, 18.1, 18.2_
    - Lighting: a warm sun (directional light) with soft shadows, a hemisphere light, a sky gradient background, and light fog starting at the island edge; night values for `night` ambience

  - [x] 9.15 Add bats in the cursed view
    - Create `src/web/scene/Bats.tsx`: a small flock circling above the island, rendered only when `bats` is true; with reduced motion the flock is slower, smaller, and has no flapping faster than 3 times per second
    - _Requirements: 7.10, 18.1, 18.2_

  - [x] 9.16 Add bubbly face expressions and hopping
    - In `src/web/scene/Citizen.tsx` (from task 7.4): draw face sprites for `happy`, `scared`, `sick`, and `praying` (bubbly eyes and mouth, dead eyes for `sick`) from the view model; citizens hop on a seed-based phase; with reduced motion hops are small and slow and the praying and scared expressions are static
    - _Requirements: 6.3, 7.10, 10.12, 18.1_
    - Faces: smaller (about half a house height), placed beside the house door, bubbly with a soft outline and a small shadow blob under them

  - [x] 9.17 Add the Chronicler orb above the castle
    - Create `src/web/scene/ChroniclerOrb.tsx`: a dark orb with a red ring and blinking eyes above the Castle, rendered only when `chronicler` is true (Cursed view); with reduced motion the eyes do not blink and the ring does not pulse
    - _Requirements: 7.10, 15.5, 18.1, 18.2_

  - [x] 9.18 Implement the postprocessing pipeline
    - Create `src/web/scene/PostFx.tsx`: tilt-shift, bloom, SSAO, vignette, film grain, and ink outline, with each effect switched by `qualityFlags` from task 9.8; tier `low` falls back to an inverted-hull outline on the instanced meshes with no composer, tier `off` renders plain; film grain is static when reduced motion is on; bloom intensity is capped so no flashing occurs
    - _Requirements: 6.4, 6.5, 18.2_

  - [x] 9.19 Compose the look-and-feel components in the scene
    - In `src/web/scene/VillageScene.tsx` mount `Houses`, `HouseStates`, `FreedDecor`, `Scenery`, `Sky`, `Bats`, `ChroniclerOrb`, and `PostFx`; every component receives the active projection (`cozyView` or `cursedView`) selected by `View_Mode`
    - _Requirements: 6.1, 6.4, 7.15, 7.16, 8.14, 8.15_
    - Camera: a higher god-view angle (about 50 degrees down) that auto-fits the whole island on load (and when the island size changes), based on the layout bounds

  - [ ]* 9.20 Write smoke tests for the scene builders
    - Create `tests/web/look-smoke.test.tsx`: for a fixed World_State, each scene component builds its instance list without WebGL (builders are pure functions that return instance descriptors); the Cozy projection yields no scaffold, broken, decor, bat, or orb instances; the Cursed projection yields them; the reduced-motion flag lowers the animation amplitude values
    - _Requirements: 7.10, 7.11, 7.12, 7.13, 18.1_

  - [x] 9.21 Add the visual check list
    - Create `tests/visual/CHECKLIST.md`: for each screenshot in `reference/screenshots/` the elements to compare (cozy bright island with clouds and water ring; night with red glowing sick districts; lantern-lit freed districts; castle with the red-eyed orb; red-tinted broken houses with dead-eyed, scared, and neutral faces), the `?quality=` tiers to try, and the 300-file 30 fps check from requirement 6.5
    - The check itself is done by a person looking at the running Village; it is not an automated task
    - _Requirements: 6.4, 6.5_

- [x] 10. Sickness and healing visuals
  - [x] 10.1 Render cursed-state visuals
    - In `src/web/scene`: red tint on the materials of Sick Citizens' houses, red glow on Sick Districts, dark Districts, dark Castle with glowing white eyes, Gravestones, Tombstones; all driven only by `cursedView`
    - Not here, because task 9 covers them: sick, scared, and praying faces (9.16), broken houses and scaffolding (9.11), lanterns and jack-o'-lanterns (9.12), and the Chronicler orb (9.17)
    - _Requirements: 9.5, 9.6, 10.13, 10.14, 11.3, 11.4, 12.8, 12.9, 24.4, 24.5_

  - [x] 10.2 Add heal animation
    - Play a heal animation on Sick-to-healthy transitions in the Cursed view only; use a non-flashing colour transition when reduced motion is on; play none in the Cozy view
    - _Requirements: 7.15, 12.2, 12.7_

  - [ ]* 10.3 Write unit tests for visual state transitions
    - Create `tests/web/transitions.test.ts`: heal transition detection, no heal in Cozy, gravestone removed when finding disappears
    - _Requirements: 7.15, 11.4, 12.2_

- [x] 11. Automatic test runs
  - [x] 11.1 Implement the scheduler reducer
    - Create `src/server/test-runner/scheduler.ts`: pure `(state, event, nowMs) -> state'` with 2 s debounce, one run at a time, exactly one follow-up, `.haunted` changes ignored, initial run at startup; no Node imports
    - _Requirements: 22.2, 22.3, 22.4, 22.6, 22.7_

  - [x] 11.2 Implement the runner and Vitest detection
    - Create `src/server/test-runner/runner.ts`: detect Vitest in `package.json` or config, run `vitest run --reporter=json` to a temp file in `.haunted`, rename atomically on success, kill and discard after 120 s or on crash, keep prior report
    - _Requirements: 22.1, 22.5, 22.8, 22.9, 22.11_

  - [x] 11.3 Wire scheduler and runner into the server
    - In `src/server/start.ts`: feed file changes and run completions to the scheduler, start the runner when due, rely on the Scanner picking up the new report
    - _Requirements: 22.2, 22.3, 22.10_

  - [x]* 11.4 Write property test for the scheduler model
    - Create `tests/server/p22-scheduler.test.ts`
    - **Property 22: Test scheduler model**
    - **Validates: Requirements 22.2, 22.4, 22.6, 22.7**

  - [ ]* 11.5 Write unit tests for the runner
    - Create `tests/server/runner.test.ts`: Vitest detection fixtures, timeout and crash with a slow fixture script, atomic rename
    - _Requirements: 22.1, 22.8, 22.9_

- [x] 12. Chronicle
  - [x] 12.1 Implement event derivation, births, deaths, tombstones
    - Create `src/core/events.ts` and update `deriveWorldState`: events with `seq` and `atMs = ctx.nowMs`; no births for the initial scan; death only for deleted paths; Tombstones for dead paths, removed on re-creation; rename gives one death and one birth; no events for paths entering or leaving the 300-file window; also sickness, healing, secret, freed, task, and finished events
    - _Requirements: 14.9, 14.11, 21.6, 24.1, 24.2, 24.3, 24.5, 24.6, 24.8, 24.9, 24.10_

  - [x] 12.2 Implement the Chronicler
    - Create `src/core/chronicle.ts`: template families per event type, variant by `citizenSeed(path)`, at most 30 words, no emoji, Evidence_Line path must be in `everSeenPaths`, no entry otherwise; pure reducer `reduceChronicle(world, events, ctx)` that groups same-type events within 3000 ms of the anchor `atMs`, closes quiet groups on `ctx.nowMs`, and picks the lowest-seed path as representative
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.10, 15.9, 21.8_

  - [x] 12.3 Wire the Chronicler into the server
    - In `src/server/http.ts` and `start.ts`: run the reducer on each derivation and on a timer tick with no events so groups close; include `chronicle` in streamed `world`
    - _Requirements: 14.1, 15.5, 15.9_

  - [x] 12.4 Build the Chronicle panel
    - Create `src/web/ui/ChroniclePanel.tsx`: parchment panel "The Chronicle", newest first, handwritten text plus monospace Evidence_Line, only in Cursed view, entries filtered by `seq >= jinxSeq`; clicking an entry moves the camera to the house or Tombstone; the Chronicler orb itself is rendered by task 9.17
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8_

  - [x]* 12.5 Write property test for birth, death, and tombstones
    - Create `tests/core/p21-births-deaths.test.ts`
    - **Property 21: Birth, death, and tombstone consistency**
    - **Validates: Requirements 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 24.8, 24.9, 21.6**

  - [x]* 12.6 Write property test for entry shape
    - Create `tests/core/p10-entry-shape.test.ts`
    - **Property 10: Chronicle entry shape**
    - **Validates: Requirements 14.2, 14.3, 14.4**

  - [ ]* 12.7 Write property test for Chronicle determinism
    - Create `tests/core/p11-chronicle-determinism.test.ts`
    - **Property 11: Chronicle determinism**
    - **Validates: Requirements 14.6**

  - [ ]* 12.8 Write property test for grouping
    - Create `tests/core/p12-grouping.test.ts`
    - **Property 12: Chronicle grouping**
    - **Validates: Requirements 14.7**

  - [x] 12.9 Chronicler voice steering
    - Create `.kiro/steering/chronicler.md` with front matter `inclusion: fileMatch` matching `src/core/chronicle.ts`, `src/core/events.ts`, and `src/web/ui/ChroniclePanel.tsx`; describe the voice taken from the existing templates: at most 30 words, gothic and calm, speaks to the user as "you", menacing but never cruel, no jokes, no emoji, no exclamation marks, every line true with the real file in the Evidence_Line
    - The story text never uses code words (file, function, bug, test, commit, error); it uses world words instead (house, quarter, road, fever, stone, the book)
    - Fix the `citizen_sick` template "A test cried out in the night" so it uses no code word
    - Add a test that no template contains those code words
    - _Requirements: 14.2, 14.3, 14.4_

- [x] 13. Checkpoint - Sickness, tests, and Chronicle work
  - Ensure all tests pass, ask the user if questions arise.

  - [x] 13.1 CLI fixes
    - `--help` prints usage and exits instead of starting a server; `start --port <n>` binds the given port
    - _Requirements: 1.1_

- [x] 14. HTTP API, hook, and MCP
  - [x] 14.1 Implement shared problems and API contract
    - Create `src/core/problems.ts` (`deriveProblems(snapshot, world)` covering Sickness_Sources, sick-by-import, secrets, unticked tasks, ignoring Phase) and `src/core/api.ts` (`StateResponse`, `parseStateResponse` returning `{ error }`)
    - _Requirements: 16.3, 16.4, 16.9, 16.10, 16.12, 21.11_

  - [x] 14.2 Implement server discovery and one-server protocol
    - Create `src/server/server-info.ts`: exclusive `wx` create of `.haunted/server.json` with `port: null`, then atomic rewrite with the real port, liveness via `process.kill(pid, 0)` and `GET /__haunted_ping` matching `projectRoot`, stale replacement, removal on clean shutdown
    - Make `start` print the live server's URL instead of starting a second one
    - _Requirements: 1.6, 23.1, 23.2, 23.3, 23.4, 23.8_

  - [x] 14.3 Complete the HTTP API
    - In `src/server/http.ts`: add `GET /__haunted_ping`, `GET /api/state` (`{ snapshot, world, problems, serverTimeMs }`, no token), reject any `Host` not `127.0.0.1:<port>` or `localhost:<port>` with 403
    - _Requirements: 16.4, 23.2, 23.7, 23.9_

  - [x] 14.4 Implement the hook and config printers
    - Create `src/cli/hook.ts` (drain stdin, read `server.json`, stale pid check, POST with 500 ms timeout, always exit 0 with no output) and `src/cli/config.ts` (`config hook`, `config mcp` snippets using `node <abs>/dist/cli.js <subcommand>`)
    - _Requirements: 8.1, 8.2, 8.3, 16.8_

  - [x] 14.5 Implement the MCP thin client
    - Create `src/mcp/client.ts` (ensure server: read `server.json`, ping, spawn detached `start --no-open`, poll up to 10 s, log URL to stderr only, bounded fetch with `parseStateResponse`), `tools.ts` (`whats_haunting`, `world_status`; `declare_finished` returns the refusal for now), `prompt.ts` (`whats-haunting-my-world`), `index.ts` (stdio, stdout carries protocol only)
    - The MCP process never scans, watches, runs tests, or computes a World_State
    - _Requirements: 16.1, 16.2, 16.3, 16.5, 16.7, 16.9, 16.10, 16.11, 16.12, 23.5, 23.6, 23.7_

  - [ ]* 14.6 Write property test for truthfulness
    - Create `tests/mcp/p07-truthfulness.test.ts`
    - **Property 7: Truthfulness of World_State and whats_haunting**
    - **Validates: Requirements 16.4, 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.8**

  - [ ]* 14.7 Write property test for one server per project
    - Create `tests/server/p23-one-server.test.ts` with a fake process table and injected spawn
    - **Property 23: One live server per project**
    - **Validates: Requirements 1.6, 23.2, 23.3, 23.4, 23.8**

  - [ ]* 14.8 Write integration tests for hook and MCP
    - Create `tests/cli/hook.test.ts` (no file, stale file, live stub, stub that never answers: exit 0, empty output, under 1 s) and `tests/mcp/tools.test.ts` (tool and prompt registration, auto-start with clean stdout, no project files opened besides `server.json`, port fallback, stale file replacement)
    - _Requirements: 1.4, 8.2, 8.3, 16.1, 16.2, 16.11, 23.4, 23.5, 23.6_

- [x] 15. Init command
  - [x] 15.1 Implement the pure init merge logic
    - Create `src/cli/init-merge.ts` with no file or process access: `resolveCommandForm(argv1, platform, options)` returns the command form to write, `buildHookDefinition(form)`, `mergeHookFile(existingText | null, form)`, and `mergeMcpConfig(existingText | null, form)`, each returning `{ ok: true, text, changed }` or `{ ok: false, error }`
    - Command forms: when the CLI runs from a local build or `npm link` use `node <absolute path to dist/cli.js> <subcommand>`; when the path is inside an npx cache (a `_npx` path segment) use `npx --yes github:Oreva-Dev9112/haunted-chronicle <subcommand>`, because the cache path does not last; an option `relative: true` writes `node ./dist/cli.js <subcommand>` for a repository that builds the tool itself
    - Hook file `.kiro/hooks/haunted-chronicle.json`: `{ "version": "v1", "hooks": [ { "name": "Haunted Chronicle prompt signal", "trigger": "UserPromptSubmit", "action": { "type": "command", "command": "<form> hook" } } ] }`; merging adds this hook to an existing `hooks` array only when no hook with that name exists, and leaves every other hook and field untouched
    - MCP file `.kiro/settings/mcp.json`: add `mcpServers["haunted-chronicle"]` with `command` and `args` for the form; an existing `haunted-chronicle` entry and every other server and key are kept as they are, even when different
    - Existing text that is not valid JSON, or is JSON of the wrong shape (for example `hooks` or `mcpServers` not an array or object), returns an error naming the file and the problem and never a merged result; output is 2-space JSON with a trailing newline, so a second merge returns `changed: false` with identical text
    - _Requirements: 8.1, 16.8_

  - [ ]* 15.2 Write property tests for merge idempotence and preservation
    - Create `tests/cli/init-merge.test.ts` with fast-check over generated existing hook files and MCP configs (extra servers, extra hooks, unknown keys)
    - Merging twice equals merging once; every pre-existing server, hook, and key is still present and equal after a merge; an existing `haunted-chronicle` entry is never replaced; invalid JSON and wrong shapes return an error and no text
    - **Validates: Requirements 8.1, 16.8**

  - [x] 15.3 Implement the `init` subcommand
    - Create `src/cli/init.ts` and route `init` in `src/cli/index.ts`: target is the current directory, or `--dir <path>`; flag `--relative` selects the repository-local form
    - Read both existing files first and compute both merges; if either file holds invalid JSON, write nothing, print which file is invalid and why, and exit with status 1
    - Create `.kiro/hooks` and `.kiro/settings` when missing; write each changed file through a temp file and rename; skip unchanged files; print one line per file saying `created`, `updated`, or `unchanged`; running twice changes nothing
    - _Requirements: 8.1, 16.8_

  - [ ]* 15.4 Write integration tests for `init`
    - Create `tests/cli/init.test.ts` with temp directories: empty project creates both files; existing unrelated hooks and servers survive; second run leaves file bytes and modification times unchanged; invalid JSON in either file leaves both files untouched and exits 1; `--dir` and `--relative` behave as described
    - _Requirements: 8.1, 16.8_

  - [x] 15.5 Run init on this repository
    - Build with `npm run build:node`, then run `node dist/cli.js init --relative` in the repository root so `.kiro/hooks/haunted-chronicle.json` and `.kiro/settings/mcp.json` hold the real hook and MCP server entries using repository-relative commands (no machine-specific absolute paths)
    - Confirm with `git check-ignore` that neither file is ignored, so they are committed with the repository
    - _Requirements: 8.1, 16.8_

  - [x] 15.6 Pre-finish-gate fixes
    - Make the scanner-flagged `FAKE_TOKEN` in `tests/server/http.test.ts` be built at runtime so the secret scanner no longer flags it, keeping the test's check the same
    - In `src/core/tasks.ts` treat Kiro optional tasks (`- [ ]*`) as optional: they never darken a District, never block the finish gate, and `whats_haunting` reports them as a separate optional count and not as problems; add a unit test; update requirements.md or design.md in one line if they say otherwise
    - _Requirements: 9.1, 9.5, 9.9, 13.5, 16.4_

- [x] 16. Checkpoint - Kiro can ask what is haunting
  - Ensure all tests pass, ask the user if questions arise.

- [x] 17. Finish gate
  - [x] 17.1 Implement the finish gate and token-protected endpoint
    - Create `src/core/finished.ts` and `applyFinishDeclaration`; clear `finished` in `deriveWorldState` when a task is unticked, a Citizen turns Sick, or a secret appears
    - Create `src/server/token.ts` (128-bit random token per start); inject it into `index.html` as `<meta name="haunted-token">`; add `POST /api/finish` (403 for bad token or Origin, 409 when the gate fails) and `GET /api/finish-status`; never put the token in `server.json`, `/api/state`, `/api/events`, or ping
    - _Requirements: 13.1, 13.2, 13.4, 13.5, 13.6_

  - [x] 17.2 Add the "It is finished" button and lit village
    - In `src/web/ui`: button enabled only when all tasks ticked, none Sick, no secrets, and Phase is cursed; sends the token; on `finished` show the text "It is finished", light all Districts, remove dark and sick styling, and show the Chronicler's final entry
    - _Requirements: 13.1, 13.2, 13.3, 13.7_

  - [x] 17.3 Finish `declare_finished` in the MCP server
    - In `src/mcp/tools.ts`: read `GET /api/finish-status`, never set the flag, return the refusal message or the "already declared by the user" message
    - _Requirements: 13.4, 16.6_

  - [ ]* 17.4 Write property test for the finished gate
    - Create `tests/server/p13-finished-gate.test.ts`
    - **Property 13: Finished gate**
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 16.6**

  - [x] 17.5 Visual pass 1 - ground and world
    - Replace board-game ground with seamless KayKit grass tiles and subtle height variation; restore the water ring and edge scenery; make cursed lighting cold moonlight; reduce tilt-shift; constrain dead trees; add district paths and borders; and give the Castle a courtyard
    - Compare cozy and cursed screenshots against `reference/` before and after each step; preserve high-tier performance and low-tier quality
    - _Requirements: 5.2, 5.3, 5.4, 6.1, 6.4, 6.5, 7.10, 10.14, 12.3, 18.1_

  - [x] 17.6 Pass 1.6 - clouds, cozy ground, paths, fences, and water
    - 6-10 clouds over the island, low and drifting with soft ground shadows (darker, lower, thicker, faster in cursed); fresh green cozy grass with per-tile variation and no seams; narrow winding district paths plus one road per district to a cobblestone castle square; fences only in connected runs; shimmering water with a light shoreline that fades into the horizon fog, no horizon band, less sky grain
    - _Requirements: 5.3, 6.1, 6.4, 7.10, 18.1_

  - [x] 17.7 Pass 1.6 - storm and sound
    - Cursed lightning: first strike 3-5 s after JINX, then every 15-30 s; two cold flashes, a jagged bolt behind the island, thunder about 1 s later; off with reduced motion
    - Web Audio synthesized thunder and wind ambience, no audio files; sound toggle in the top bar, off by default
    - _Requirements: 7.10, 8.5, 18.1, 18.2_

  - [x] 17.8 Pass 1.6 - title font and UI styling
    - OFL gothic font from `@fontsource` for "Nevermerge" and Caveat for "Welcome to <project>", both credited in `CREDITS.md`; a soft dark backdrop behind the title; stats card and all buttons styled like the Chronicle panel
    - _Requirements: 7.1, 7.13, 8.6_

  - [x] 17.9 Pass 1.7 - cursed clouds, readable night, and stronger lightning
    - Cursed clouds sit above the castle, dark blue-grey, soft and partly see-through with the moon visible through gaps; cursed houses keep readable shapes, roof colours and faces under cold blue moonlight and a rim light; freed-district lantern pools are smaller and warmer with no island-wide haze
    - Lightning: two flashes of about 120 ms at peak about 0.7, never a white-out, at least 15 s between strikes; the bolt stays visible for 0.5 s
    - _Requirements: 7.10, 12.4, 18.2_

  - [x] 17.10 Pass 1.7 - Chronicle tab and title placement
    - The Chronicle panel collapses to a small "The Chronicle" tab while it has no entries, opens automatically on the first entry, and can be collapsed or expanded by the user at any time
    - The title box never overlaps the top-right buttons and moves below them on narrow windows
    - _Requirements: 7.1, 8.6, 15.1, 15.2_

  - [x] 17.11 Pass 2 - walking citizens with bodies and moods
    - Every Citizen gets a small round body under a camera-facing face, clearly visible in the default wide view; Citizens stroll along their District's paths between the door and nearby spots, pausing and turning with a gentle bob at varied speeds
    - Mood in movement: healthy Citizens stroll calmly; in a Dark District they huddle near the door, shiver and glance around; Sick Citizens limp slowly with the red tint, then go inside; when a District is freed its Citizens gather around the new lantern for a few seconds, bouncing
    - Movement logic is pure (`sceneMath`) with unit tests; Citizens are instanced; they still walk on `low`; with reduced motion they stand still
    - _Requirements: 6.3, 7.10, 10.12, 12.2, 12.3, 18.1_

  - [x] 17.12 Pass 2 - spooky and ambient life
    - Cursed view: pale ghost wisps drift out of cursed houses and fade, bats circle the castle, crows sit on fences and fly off when Citizens pass
    - Ambient: chimney smoke, the castle flag waving, trees swaying gently, water rippling, fireflies in Freed Districts
    - Smoke and particles are instanced; fewer particles on `low`; no particles with reduced motion; 60 fps with 180 files on `high`
    - _Requirements: 6.1, 6.5, 7.10, 12.4, 18.1, 18.2_

- [x] 18. Recording and hosted demo
  - [x] 18.1 Implement the Recording codec
    - Create `src/core/recording.ts`: `Recording` with frames `{ atMs, snapshot, signal? }`, `printRecording`, `parseRecording` rejecting decreasing `atMs` and naming the field
    - _Requirements: 19.8_

  - [x] 18.2 Implement the `record` command
    - Create `src/cli/record.ts`: connect to the live server (`GET /api/state`, SSE), write `atMs` as time since recording start, save to `--out`
    - _Requirements: 19.9_

  - [x] 18.3 Build the demo player and static build
    - Create `src/demo/recordingPlayer.ts` (feeds frames to `deriveWorldState` and `applyPromptSignal` with `ctx.nowMs = frame.atMs`) and `src/demo/main.tsx` reusing `src/web` components; play, pause, restart controls; starts at the cozy start; no network calls beyond its own assets
    - _Requirements: 19.1, 19.3, 19.4, 19.5, 19.6_

  - [x] 18.4 Create the shipped recording
    - Do not hand-write a session. Create `src/demo/recording.json` as a tiny placeholder: at most 3 frames, valid for the Recording schema (non-decreasing `atMs`), with a `projectName` of `PLACEHOLDER - record a real session` and one or two obviously fake paths such as `PLACEHOLDER.md`
    - Add a short comment-style notice in `src/demo/README.md` that this file is a placeholder and that the real recording is made with `haunted-chronicle record --out src/demo/recording.json` during a real session (see the Notes section)
    - The demo shows this placeholder until it is replaced. This task does not satisfy requirement 19.2, which stays open until a real recording is committed
    - _Requirements: 19.3, 19.6, 19.8_

  - [ ]* 18.5 Write property test for Recording round trip
    - Create `tests/core/p16-recording-roundtrip.test.ts`
    - **Property 16: Recording round trip**
    - **Validates: Requirements 19.8**

  - [ ]* 18.6 Write tests for the demo
    - Create `tests/demo/recording.test.ts`: the shipped recording parses; the demo build output has no server code or network calls
    - Add a conditional block that is skipped while the recording is the placeholder (detected by the `PLACEHOLDER` project name) and, once a real recording replaces it, checks the full arc of requirement 19.2: first prompt, test failure, sickness spread, healing, a Gravestone that appears then disappears, last Task ticked, and "It is finished"
    - _Requirements: 19.1, 19.2, 19.6_

- [x] 19. Deploy the demo on Vercel
  - [x] 19.1 Make the demo base-path aware
    - Create `src/web/assets.ts` with a pure `assetUrl(path, base)` that joins a base such as `/sub/` and a relative path without double slashes; use it for `models/kit.glb` in the kit loader (task 9.10) and for the recording JSON in `src/demo/main.tsx`, with `base` taken from `import.meta.env.BASE_URL`
    - In `vite.config.demo.ts` read the base from `DEMO_BASE`, defaulting to `/` (the demo is hosted at the root of https://haunted-chronicle.vercel.app/); the live web build also uses base `/`
    - _Requirements: 19.1, 6.1_

  - [ ]* 19.2 Write unit tests for `assetUrl`
    - Create `tests/web/assets.test.ts`: base with and without trailing slash, path with and without leading slash, root base `/`
    - _Requirements: 19.1_

  - [x] 19.3 Add the base-path check script
    - Create `scripts/check-demo-base.mjs`: scan `dist/demo` HTML, JS, and CSS for root-relative URLs that do not start with the base (for example `/models/`, `/assets/`, `/recording`), confirm `dist/demo/models/kit.glb` and the recording JSON exist, and exit non-zero with the offending file and URL
    - Add the npm script `check:demo` and remove stray `.DS_Store` files from the demo output
    - _Requirements: 19.1_

  - [ ]* 19.4 Write a test for the check script
    - Create `tests/demo/base-path.test.ts`: a fixture directory with a bad `/models/kit.glb` reference fails the script; a fixture with `/models/kit.glb` passes
    - _Requirements: 19.1_

  - [x] 19.5 Add the GitHub Actions workflow (superseded by 19.7)
    - First version: a demo build workflow `.github/workflows/deploy-demo.yml`, replaced by the CI-only `ci.yml` in 19.7
    - _Requirements: 19.1_

  - [x] 19.6 Add Vercel hosting for the demo
    - Add `vercel.json` (install `npm ci`; build `DEMO_BASE=/ npm run build:demo && DEMO_BASE=/ npm run check:demo`; output `dist/demo`; `framework: null`; long cache headers for `kit.glb` and fonts); Vercel is the only host
    - Add Vercel Web Analytics with `@vercel/analytics` `inject()` to the demo only, never the live village; allow same-origin `/_vercel/insights` in the demo network check
    - _Requirements: 19.1, 19.6_

  - [x] 19.7 Vercel only: replace the Pages deploy with CI
    - Replace `.github/workflows/deploy-demo.yml` with a CI-only workflow `ci.yml` named "CI" (on push and pull request: `npm ci`, `npm test`, `npm run test:e2e`, `npm run build`, `check:demo` with `DEMO_BASE=/`; no Pages permissions or steps); make the demo's default base path `/`; update the spec, design, steering and READMEs to say the demo is hosted on Vercel at `https://haunted-chronicle.vercel.app/`
    - _Requirements: 19.1_

- [x] 20. Director mode
  - [x] 20.1 Implement Director_Mode
    - Create `src/web/scene/camera/DirectorMode.tsx`: toggle, shots in order (wide, castle, sick houses, freed district, finale), letterbox bars, hide zoom buttons and Cozy/Cursed toggle, Escape restores the previous camera, render in the current `View_Mode`; use cuts when reduced motion is on
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7_

  - [ ]* 20.2 Write component tests for Director_Mode
    - Create `tests/web/director.test.tsx`: shot order, Escape restores camera, controls hidden
    - _Requirements: 17.2, 17.4, 17.5_

- [x] 21. Reduced motion
  - [x] 21.1 Implement the Reduced_Motion setting
    - Extend `src/web/state/reducedMotion.ts` (created in task 9.7) and add a settings control: keep the `prefers-reduced-motion` default, persist in local storage, replace JINX flash and Reveal with a fade, heal with a colour transition, Director shots with cuts, no flashing more than 3 times per second
    - _Requirements: 8.8, 8.13, 12.7, 17.6, 18.1, 18.2, 18.3, 18.4_

  - [ ]* 21.2 Write component tests for Reduced_Motion
    - Create `tests/web/reduced-motion.test.tsx`: no flash class or keyframe, persistence, first-load default
    - _Requirements: 8.13, 18.2, 18.4_

- [x] 22. Intro buttons and intro line
  - [x] 22.1 Add Skip intro, Replay intro, and the intro line
    - In `src/web/ui/IntroOverlay.tsx`: "Skip intro" while cozy ends the intro and removes the overlay, "Replay intro" appears afterward and restarts it, show the line "For people building with AI agents who lose track of what the agent broke, what's unfinished and what's risky."; show all in the Demo too
    - _Requirements: 7.5, 7.6, 7.7, 7.8, 7.9, 19.7_

  - [ ]* 22.2 Write component tests for the intro
    - Create `tests/web/intro.test.tsx`: skip, replay, intro line text in live app and demo
    - _Requirements: 7.6, 7.8, 7.9, 19.7_

  - [x] 22.3 Group settings in the top bar
    - Keep Cozy, Cursed, Director, and Send first prompt in the top bar; move Quality, Sound, and Reduce motion into one "Settings" button (`hc-btn`) that opens a small parchment menu; keyboard and screen-reader accessible, Escape closes it; same in the live village and the Demo
    - _Requirements: 6.9, 18.1, 19.7_

- [x] 23. End-to-end test on a fresh project
  - [x] 23.1 Create the e2e harness
    - Create `tests/e2e/harness.ts`: temp project with a small Vitest suite, a `.kiro/specs/demo/tasks.md`, built CLI start, helpers to read `/api/state`, edit files, and call the MCP client; the e2e tests use their own fixture project and never read the shipped demo recording
    - _Requirements: 1.1, 22.1_

  - [x] 23.2 Write the main-loop end-to-end test
    - Create `tests/e2e/main-loop.test.ts` covering in order: happy village in cozy Phase with real state hidden from Cozy view; first prompt via the hook triggers JINX; a source edit breaks a test and sickness spreads to importers; `whats_haunting` returns the real file and line; the fix heals Citizens and frees the District; the last task is ticked; user declaration via token sets `It is finished`; all Districts lit
    - _Requirements: 8.4, 10.8, 12.1, 12.3, 13.2, 13.3, 16.3, 22.2_

  - [ ]* 23.3 Write the packaging smoke test
    - Create `tests/e2e/packaging.test.ts`: `npm pack --dry-run` lists `dist/cli.js`, `dist/web/index.html`, `dist/web/models/kit.glb`; install the tarball in a temp dir and run `haunted-chronicle --help`
    - _Requirements: 1.1, 6.1_

  - [x] 23.4 Split the e2e suite from the unit and property tests
    - Move the e2e tests into their own sequential Vitest project; `npm test` runs unit and property tests only; `npm run test:e2e` runs the e2e tests and builds first when `dist/` is missing or older than `src/`; the Pages workflow runs `npm test` then `npm run test:e2e`
    - _Requirements: 1.1, 22.1_

  - [x] 23.5 Persist the story across restarts
    - Save Phase, `jinxSeq`, the Chronicle, and the Finished flag in `.haunted/state.json` and restore them on start, so a restart never resets a cursed village to cozy; `start --fresh` ignores saved state; never store secret values or the token; Tombstones stay in memory only
    - _Requirements: 8.9, 13.5, 14.1, 24.6_

  - [x] 23.6 Show "Send first prompt" only without the Kiro hook
    - Hide the button when `.kiro/hooks/haunted-chronicle.json` exists, keep it as a fallback when no hook is found, never show it in the Demo
    - _Requirements: 8.1, 19.7_

  - [x] 23.7 Replay long sessions in a few minutes
    - The Demo player compresses idle gaps longer than 8 s down to 8 s (2 s until task 35); if a Recording of a long session (about 220 files, 1-2 hours) would exceed about 2 MB, store frames as diffs
    - _Requirements: 19.3, 19.5, 19.8, 19.9_

  - [x] 23.8 Fit the replay to about 3 minutes
    - `record` merges frames less than 1 s apart; the Demo player caps idle gaps at 8 s (2 s until task 35), then scales the whole replay to about 3 minutes while showing no frame for less than 0.3 s; show elapsed / total next to Play, Pause, and Restart
    - _Requirements: 19.3, 19.4, 19.8, 19.9_

  - [x] 23.9 Curse on the first sign of work
    - Find why an earlier Kiro prompt did not curse the village (did the hook fire, which port, was the curse lost on restart)
    - The curse starts on the first Prompt_Signal or the first change to a tracked file after start, ignoring the Tool's own outputs and anything gitignored; with saved state an already cursed project opens cursed
    - _Requirements: 8.1, 8.4, 8.7, 8.9_

  - [x] 23.10 Clean top bar
    - Remove "Send first prompt"; move Cozy and Cursed into Settings as "Preview: Cozy / Cursed" (preview only, never changes the Phase); the main bar keeps only Director and Settings, in the live village and the Demo
    - _Requirements: 6.9, 8.14, 8.15, 19.7_

  - [x] 23.11 Bug fixes - citizens, walking paths, and camera
    - Each Citizen is one pastel bean body, slightly darker than its face colour, with the face drawn on the upper front of that body; no separate head and no ring; same size as now
    - Walking paths stay outside house footprints; the camera's minimum zoom distance never clips models, and the title never covers the castle at default zoom
    - _Requirements: 6.3, 7.1, 18.1_

  - [x] 23.12 Bug fixes - cozy tint, ground, smoke, and fences
    - The Cozy view never shows cursed tints (castle and nearby houses stay their cozy colours); cloud shadows are soft and light
    - The ground reads as one continuous surface up close; smoke is small puffs that rise about one house height and fade, with no dots in the sky; every fence piece lies flat along its hex edge, with a test
    - _Requirements: 6.1, 7.10, 7.11, 8.14_

  - [x] 23.13 Motion polish - citizen walking
    - Citizens step with a slight bounce and sway, ease in and out of starts and stops, turn smoothly, and squash on landing and stretch while moving, gently; two Citizens meeting on a path never pass through each other (one steps aside or waits); body shape unchanged; all stopped under Reduced_Motion
    - _Requirements: 6.3, 18.1_

  - [x] 23.14 Motion polish - shared wind and settling
    - Smoke, wisps, and flags follow one subtle shared gust pattern; when a District is freed its house and fence pieces briefly ease into place; all stopped under Reduced_Motion
    - _Requirements: 6.1, 12.3, 18.1_

  - [x] 23.15 Visual fix - round citizens, face on the surface, orb clearance
    - Citizens are round bubbles as wide as they are tall (circular lathe profile, `BEAN_RADIUS` 0.5, same height); the face sits on the body surface facing the camera, tilted up at most 35 degrees; the camera's zoom and orbit limits keep it clear of the Chronicler orb; all motion work is kept
    - _Requirements: 6.3, 15.5_

  - [x] 23.16 Visual fix - lit, curved, better-proportioned faces
    - Citizen faces are lit like the body (never brighter than the body at night, still bright in Cozy), sit on the sphere as a small curved patch, are about 30% bigger with eyes further apart and slightly below the middle, a wider and thicker smile just under the eyes and cheeks under the outer eye corners, and never show through houses or other Citizens; round bodies, size, motion and door tests unchanged
    - _Requirements: 6.3, 7.10_

  - [x] 23.17 Spooky pass A - rain, darker night, meaningful lightning, storm sound
    - Cursed view only (Cozy unchanged and never showing the real state): wind-driven instanced rain with splash rings and wet paths and roofs, heavier with more sick Citizens, stopping when the village is finished; a deeper night sky with drifting low ground fog; lightning that strikes near a newly sick house with a window flash, more frequent random strikes when many are sick, a scene-wide flash from the bolt's side, castle eyes flaring, and thunder delayed by distance; never more than 3 flashes per second
    - Reduced motion: no rain movement, no camera shake, lightning as a soft glow; low tier: about a third of the raindrops and no splashes; sound stays off by default and is synthesized (rain hiss following rain strength, deeper rolling thunder, wind gusts rising with the rain)
    - _Requirements: 7.10, 8.5, 18.1, 18.2_

  - [x] 23.18 Spooky pass A fixes - base drizzle, visible fog, darker night
    - Cursed and not finished: rain strength is at least 0.25 even with no sick files, sick files add up to the maximum, the wet look comes on with the base drizzle; the ground fog is clearly visible from the default camera (low, up to door height, thickest on the outer ring and pooling along the lanes); the pale band behind the island matches the sky and the overall scene light is about 15% lower while lanterns, windows and castle eyes keep their brightness; a localhost-only `?rain=0..1` URL flag overrides rain strength for checking, never in the demo build and never saved to state
    - _Requirements: 7.10, 8.5, 18.1_

  - [x] 23.19 Spooky pass A polish - thin rain, softer low fog, subtler splashes
    - Cursed view only: rain streaks stay about 2 px wide at most and fade out near the camera; the ground fog tops out near 0.5, fades near the camera and has soft edges so Citizen faces stay readable at default zoom; splash rings are half the size, about 40% as bright and fade faster
    - _Requirements: 7.10, 18.1_

  - [x] 23.20 Performance - draw calls, pixel ratio, adaptive quality
    - Cap the pixel ratio at 1.5 on High and 1 on Medium and Low; draw all Citizen faces in one instanced mesh with one expression atlas, and fog, rain, and splashes as one instanced draw each, staying under 200 draw calls for a 250-file village; adaptive quality steps one tier down when fps stays under 45 for 3 s (SSAO first, then tilt-shift, then half the fog and rain), never steps back up in a session, and shows the active tier in Settings; pre-compile materials at load and allocate nothing inside `useFrame`; pause rendering while the tab is hidden; no visual redesign
    - Done in 23.22: pixel ratio caps, instanced faces, adaptive quality (threshold now 25 fps), warm-up and hidden-tab pause; see 23.22 for the measured results.
    - _Requirements: 6.5_

  - [x] 23.21 Save Tombstones across restarts
    - Save Tombstones (path, tile, time) in `.haunted/state.json` and restore them on start, so a deleted file's stone survives a restart while its Chronicle entry does
    - _Requirements: 24.5, 24.6_

  - [x] 23.22 Performance pass 2 - garbage-collection freezes, frame cost, adaptive threshold
    - Measured on the real GPU (1536x1152 canvas at ratio 1.5, cursed, 250 files): 121 draw calls but 30 fps, a 350 ms freeze every 3 s plus a 233 ms one 0.47 s later, a heap sawtooth of about 12 MB, 990 ms and 862 ms freezes in the first 10 s after load, and adaptive quality dropping within 30 s
    - Find and remove what allocates (no heap sawtooth over 2 MB in 30 s, no frame over 50 ms after the first 5 s); find where the 33 ms per frame goes and reach 60 fps on High at 1280x720; lower the adaptive threshold from 45 to 25 fps; make the warm-up cover whatever freezes after load; no visual redesign
    - _Requirements: 6.5_
    - Result: 60 fps on High was not reachable on this Mac's Intel UHD 630 (the GPU is the bottleneck at about 14.5 ms per frame; measured 44 fps at 1536x1152 by the user, 43-45 fps at 1920x1080 and 56 fps at 1536x1152 in the agent's interleaved runs; no freezes over 125 ms after load). Allocation fell from about 120 MB/s to 7-10 MB/s, but a heap sawtooth of about 9-13 MB remains

  - [x] 23.23 Cartoon citizens and expressions
    - Citizens get two-tone toon shading with one small soft highlight, a bold dark ink outline (about 2-3 px at default zoom, one instanced draw, fully dark at night), bigger simple faces (solid dark oval eyes with a tiny catch-light, a small clear mouth) and a soft round contact shadow; Cozy: gentle smile with pink cheeks; Cursed healthy: scared (wide eyes, small pupils, wobbly "o" mouth, sweat drop), glancing up when the orb passes and flinching at every lightning strike; Sick: green-grey tint with a faint red pulsing rim, droopy half-closed eyes, a frown, a slow limp; reduced motion: no trembling, flinching or flicker; anything new is instanced
    - _Requirements: 6.3, 7.10, 10.12, 18.1_

  - [x] 23.24 The Chronicler orb watches the village
    - Cursed only: the orb roams at about twice house height on a slow wandering path outside the camera keep-out; every 8-15 s it stares at a random Citizen with a narrow pale beam for 2-3 s while that Citizen freezes and trembles; it zaps a newly sick house with a short red beam within about 2 s before the lightning lands, touches a healed Citizen with a soft gold beam, hovers over a new Tombstone, and returns to the castle and dims on "It is finished"
    - When `whats_haunting` runs, the MCP_Server posts the root-cause path to a same-origin `POST /api/focus`; the server sends it over SSE and the orb spotlights that file for 5 s; cosmetic only, nothing saved; low tier draws no beams; reduced motion has no beam flicker
    - _Requirements: 7.10, 15.5, 16.1, 18.1, 23.9_

  - [x] 23.25 Death records and hover cards
    - Record at the moment of death and save with each Tombstone: time of death, first seen, size, and how many files imported it; citizen hover cards show name, file, state (Healthy; Sick with the failing test and line or "caught it from X"; Secret buried here with the file and line, never the value), imports and imported-by counts; the Cursed stats card adds "Graves: N"; the Cozy view still conceals the real state
    - _Requirements: 7.11, 7.13, 11.2, 21.1, 24.5_

  - [x] 23.26 Death and revival scene, readable tombstones, secret graves
    - Cursed: on deletion the Citizen rises as a pale ghost, the house sinks over about 2 s, the orb flies over, a bell tolls if sound is on, and a headstone with the engraved file name, moss and two flickering candles rises; a faint ghost sometimes sits beside it; hovering or clicking a Tombstone shows "Here lies <name>" with death time, lifetime, size and importers, ending "Dead, but not forgotten."; on re-creation the ghost returns and the stone sinks; secret graves are cracked stones with a faint red glow and a card naming the file and line, never the value; reduced motion shows final states only; everything new is instanced
    - _Requirements: 11.3, 11.4, 18.1, 24.4, 24.5, 24.8_

  - [x] 23.27 Spooky extras, bold outline, Director orb shot
    - Cursed: glowing eyes blink in dark windows of sick houses now and then; thin mist over graves and pale ghosts rising from them; bats burst from the castle tower and crows scatter on nearby strikes and return; the JINX rolls fog in from the edges over about 3 s, then the first thunder and the rain; both views: the Citizen outline is about 4-5 px at 1920x1080; Director_Mode gains a shot that follows the orb from close behind for about 6 s while it stares or zaps; reduced motion shows final states only; about 44 fps at 1536x1152 kept
    - _Requirements: 7.10, 8.5, 17.2, 18.1, 6.5_

- [x] 24. Steering files
  - [x] 24.1 Create the product steering file
    - Create `.kiro/steering/product.md`: what Haunted Chronicle is, who it is for (the intro line of requirement 7.9), the cozy to cursed story, the rule that only the user declares the project finished, and the rule that the world never lies; describe only behaviour that exists in the code at this point
    - _Requirements: 1.1_

  - [x] 24.2 Create the tech steering file
    - Create `.kiro/steering/tech.md`: TypeScript, one npm package with one bin, pure `src/core` with injected clock, Vitest and fast-check, React Three Fiber for the Village, MCP SDK, chokidar, and the build and test commands from `package.json`
    - _Requirements: 1.1_

  - [x] 24.3 Create the structure steering file
    - Create `.kiro/steering/structure.md`: the real directory layout (`src/core`, `src/server`, `src/mcp`, `src/cli`, `src/web`, `src/demo`, `tests`), which modules may import which, the core purity rule, and the test file naming for property tests
    - _Requirements: 1.1_

- [x] 25. README
  - [x] 25.1 Write the README usage sections
    - Read the existing `README.md`, keep its licence and credits links (`LICENSE`, `CREDITS.md`), and rewrite it with: what Haunted Chronicle is; the line "For people building with AI agents who lose track of what the agent broke, what's unfinished and what's risky."; how to run it (`npx github:Oreva-Dev9112/haunted-chronicle`, `npm link`, `init`, `start`, `mcp`, `hook`, `record`); how to see the demo
    - State the demo status truthfully: link the Vercel address `https://haunted-chronicle.vercel.app/` and say it plays a placeholder recording unless `src/demo/recording.json` is a real recording; include a short "Recording the demo" section with `haunted-chronicle record --out src/demo/recording.json`
    - Mention only commands, files, and features that exist in the repository
    - _Requirements: 1.1, 1.5, 16.8, 19.9_

  - [x] 25.2 Write the "How I used Kiro" section
    - Add to `README.md`: the spec in `.kiro/specs/haunted-chronicle` (requirements, design, tasks), the steering files in `.kiro/steering`, the prompt hook in `.kiro/hooks/haunted-chronicle.json` created by `init`, and the MCP server in `.kiro/settings/mcp.json` with its `whats_haunting`, `world_status`, and `declare_finished` tools; each claim names the file that backs it
    - _Requirements: 8.1, 16.1_

  - [ ]* 25.3 Write a test that README claims point at real files
    - Create `tests/readme.test.ts`: every repository path in backticks in `README.md` exists, every subcommand listed is registered in `src/cli/index.ts`, and the section names the steering, hook, and MCP files only if they exist
    - _Requirements: 1.1_

- [x] 26. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 27. Creatures of the fever
  - [x] 27.1 Spider model and placement
    - Build one spider mesh (body, legs) as a single `InstancedMesh` in a render class; place spiders on the walls and roof of a house with a pure, seeded placement function using the measured house footprint and height tables
    - _Requirements: 25.1, 25.8_

  - [x] 27.2 Spider count and scatter logic
    - Track in page memory when each Citizen was first seen Sick; pure `spiderCount(sickForMs, tier)`: 1, plus 1 per 20 s, at most 6; on heal in the Cursed_View, spiders scatter and vanish within about 1.5 s
    - _Requirements: 25.1, 25.2_

  - [x] 27.3 Bats over sick houses
    - Reuse the existing bat instanced mesh: 2 or 3 bats by seed circle above each Sick house, at most 24 in total
    - _Requirements: 25.3_

  - [x] 27.4 Gates, quality and reduced motion
    - No creatures in Cozy or while Finished; Low quality halves spiders (at least 1 per Sick house) and bats; Reduced_Motion: spiders sit still, bats do not circle, healed spiders vanish at once
    - _Requirements: 25.4, 25.5, 25.6, 25.7_

  - [x] 27.5 Write tests for the creatures
    - Spider count by time sick, scatter on heal, none in Cozy, none after finish, the 24-bat cap, Low and Reduced_Motion behaviour, at most 2 extra draw calls in the draw-call budget, and an allocation test in the `tests/web/perf-pass2.test.ts` style
    - _Requirements: 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7_

- [x] 28. Living eyes
  - [x] 28.1 Bigger catchlights
    - Redraw the scared cell with pupils at about 0.55 of the eye radius and a bigger white highlight, add a small highlight to the sick eyes, keep the happy highlight
    - _Requirements: 26.1_

  - [x] 28.2 Closed-eye atlas cells
    - Add happy closed (curved lines), scared squeezed shut and sick fully closed cells; reuse the unused praying cell and grow the square `ATLAS_GRID` to 3 if needed; keep the one face `InstancedMesh`
    - _Requirements: 26.2, 26.3_

  - [x] 28.3 Shader blink timing by mood
    - A time uniform plus a per-instance blink phase and closed-cell offset in the face shader, written only when a Citizen's expression cell changes; a pure `blinkState(mood, seed, tMs)` defines the per-mood timing
    - _Requirements: 26.2_

  - [x] 28.4 Flinch squeeze
    - During the existing strike flinch (`FLINCH_WINDOW_MS`, `flinchStaggerMs`), scared faces squeeze their eyes shut, then open them again
    - _Requirements: 26.3_

  - [x] 28.5 No blink under the orb's stare, and reduced motion
    - The Citizen the orb stares at does not blink; under Reduced_Motion every Citizen's eyes stay open; the glance up toward the orb still works with closed eyes
    - _Requirements: 26.4, 26.5, 26.6_

  - [x] 28.6 Write tests for living eyes
    - Update the face-atlas pins on purpose (`ATLAS_GRID`, `FACE_TEXTURE_LIMIT`, cell offsets); test the pure blink timing for the per-mood ranges and determinism from the seed; cover no blink under Reduced_Motion or under the stare; confirm the draw budget is unchanged; add an allocation test if any per-frame code changes
    - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.5, 26.6_

- [x] 29. Camera controls for trackpads
  - [x] 29.1 Arrow keys pan the camera
    - Use OrbitControls key events on the window so arrow keys pan; ignore them while focus is in a text field, select or editable element, and while Director_Mode is active; the camera guard limits still apply
    - _Requirements: 6.11, 6.12, 6.13_

  - [x] 29.2 Controls hint
    - A small hint in the bottom-left corner in the handwritten font (text updated in 29.4 and 29.5); it fades after 8 s and returns while the small "?" button is hovered or focused; hidden during Director_Mode; respects Reduced_Motion (no fade animation)
    - _Requirements: 6.13_

  - [x] 29.3 Write tests for the camera controls
    - The exact hint text, the fade after 8 s and the "?" button bringing it back; arrow-key gating (no pan in a text field or during Director_Mode); the mouse wheel still zooms and nothing else in the controls changed (same OrbitControls settings and guard limits)
    - _Requirements: 6.10, 6.11, 6.12, 6.13_

  - [x] 29.4 Drag to turn, moving on the ground
    - OrbitControls with the default mouse buttons (LEFT ROTATE, MIDDLE DOLLY, RIGHT PAN) and touches (ONE ROTATE, TWO DOLLY_PAN): plain drag turns, Shift-drag or right-drag moves, scroll or pinch zooms; `screenSpacePanning` false so moving stays on the ground plane; damping off. (An earlier version used `MapControls` with drag to move; it was switched back to drag to turn.)
    - Arrow keys move on the ground plane relative to where the camera faces (Up forward, Down back, Left and Right sideways); the orbit target stays clamped to the island radius plus 2 tiles
    - Hint text: "Drag to turn · Shift-drag to move · Scroll or pinch to zoom · Arrows to move"; tests pin the mouse buttons, touches, `screenSpacePanning` false and the hint text, and cover arrow keys on the ground plane and the target clamp
    - _Requirements: 6.10, 6.11, 6.12, 6.13_

  - [x] 29.5 Two-finger swipe moves
    - A capture-phase `wheel` listener on the controls' DOM element classifies each event before OrbitControls sees it: Ctrl held (trackpad pinch or Ctrl+wheel) or `deltaMode` not 0 means zoom, passed through; `deltaX` not 0, or a fractional or small `deltaY` (under 50 px), means a trackpad swipe, so `preventDefault`, `stopImmediatePropagation` and move on the ground plane with the arrow-key ground math scaled by `deltaX` and `deltaY`; otherwise (a whole `deltaY` step of 50 px or more) it is a mouse wheel, passed through to zoom
    - Press-drag still turns; Shift-drag, right-drag and the arrow keys still move; the target clamp, the camera guard and Director_Mode gating (no moving while directing) still apply
    - Hint text: "Drag to turn · Two-finger swipe or arrows to move · Pinch or scroll wheel to zoom"
    - Tests: the classifier as a pure function (pinch, mouse notch, line mode, trackpad swipe with and without `deltaX`), pan events never reach OrbitControls, zoom events do, no moving in Director_Mode, and the new hint text
    - _Requirements: 6.10, 6.11, 6.12, 6.13_

- [x] 30. The Chronicler's voice
  - [x] 30.1 Voice line assets
    - Download the eight takes (sick-1..3, scared-1..3, tombstone, secret) from the links given by the user into a temporary folder outside the repo; with ffmpeg, trim leading and trailing silence (about -50 dB) with a 30 ms fade in and out, normalise to about -16 LUFS, mono, 44.1 kHz, 96 kbps MP3, and write only the final files to `public/audio/voice/<id>.mp3`; never commit the raw downloads
    - Make sure the files reach `dist/web` and `dist/demo`, are served by the village server, ship in the npm package, and are required by `check:demo`
    - _Requirements: 27.1_
  - [x] 30.2 Pure voice selection and gating
    - `VOICE_LINES` (id, group, caption), `voiceGroupFor`, `pickLine` with no repeat within a group, `voiceAllowed` (Cursed, not finished, Sound on)
    - _Requirements: 27.2, 27.3, 27.5, 27.6_
  - [x] 30.3 Voice player with preload, one voice at a time and ducking
    - Decode the eight files when Sound is turned on (not on page load), play one line at a time and ignore requests while one plays, duck rain and thunder a little while it plays; works in the local Village and the Hosted_Demo
    - _Requirements: 27.4, 27.8, 27.9_
  - [x] 30.4 Clicks speak, caption and ring flare
    - Clicking a Citizen, Tombstone or Secret_Grave still pins its card and, when allowed, plays the line for its group; the pinned card shows the italic caption `The Chronicler: "<words>"` while it plays; the orb's red ring flares while it plays, not under Reduced_Motion; nothing in Cozy or once Finished
    - _Requirements: 27.2, 27.5, 27.6, 27.7, 27.10_
  - [x] 30.5 README credit
    - Under credits add "The Chronicler's voice was made with ElevenLabs (Starter plan, commercial licence)."; update the sound notes that say "no audio files"
    - _Requirements: 27.1_
  - [x] 30.6 Write tests for the Chronicler's voice
    - State-to-group selection, no repeat within a group, no overlap while a line plays, gating (Cozy, Finished, Sound off are silent), the caption text for each file, all eight files exist in `public/audio/voice`, and clicks still pin the card
    - _Requirements: 27.1, 27.2, 27.3, 27.4, 27.5, 27.6, 27.10_
- [x] 31. Sound polish
  - [x] 31.1 Softer rain
    - In `src/web/audio/storm.ts` only: `RAIN_LEVEL` 0.16 to 0.09, rain high-pass 900 Hz to 350 Hz, `rainTargets` low-pass from `2200 + 4800*r` to `1100 + 1500*r`; thunder, wind and bell unchanged; update tests that check these numbers
    - _Requirements: 28.1_
  - [x] 31.2 Sfx assets, preload and check:demo
    - `public/audio/sfx/zap-1.mp3` and `scream.mp3` exist; decode them when Sound is turned on (like the voice preload); skip silently if not decoded; ship them in `dist/web`, `dist/demo`, the server and the npm package; require them in `scripts/check-demo-base.mjs` (any `zap-*.mp3` that exists is also served)
    - _Requirements: 28.5, 28.6_
  - [x] 31.3 Zap on each strike, scream at the curse
    - Pure `zapAllowed(lastMs, nowMs)` throttle (1.5 s); on lightning landing on a newly sick house play one random `zap-*.mp3` quietly through the bed gain; play `scream.mp3` once on the real JINX at the first thunder only, never on loading a cursed village or a Preview switch; only when Sound is on; no visual change, draw calls unchanged
    - _Requirements: 28.2, 28.3, 28.4, 28.7_
  - [x] 31.4 README credit
    - Credit ElevenLabs sound effects next to the voice credit
    - _Requirements: 28.6_
  - [x] 31.5 Write tests for the sound polish
    - New `rainTargets` values, the zap throttle as a pure function, the scream fires only on the real JINX, nothing plays with Sound off
    - _Requirements: 28.1, 28.2, 28.3, 28.4, 28.5_
- [x] 32. Recorded rain and thunder
  - [x] 32.1 Recorded rain, thunder and zap level
    - Replace the synthesized rain hiss in `src/web/audio/storm.ts` with `rain.mp3` as a looping `AudioBufferSourceNode` through the bed gain (loopStart 0.05 s, loopEnd duration minus 0.05 s), gain `0.35 * (0.25 + 0.75 * r)` from `rainTargets`, 0 when the rain stops, existing fade times, no rain low-pass, wind unchanged; each strike plays `thunder.mp3` with gain `0.6 * loudness` and a playbackRate in 0.88 to 1.08 chosen deterministically from the strike seed and index, falling back to the synthesized thunder if not decoded; zap gain 0.9 to 0.4; decode both files with the other sfx when Sound is turned on; require both in `scripts/check-demo-base.mjs`; no visual change, draw calls unchanged
    - _Requirements: 28.7, 28.8, 28.9, 28.10, 28.11_
  - [x] 32.2 Write tests for the recorded rain and thunder
    - Rain gain values, the deterministic thunder playbackRate range, the fallback when not decoded, nothing plays with Sound off, ducking still applies to rain and thunder
    - _Requirements: 28.8, 28.9, 28.10_
- [x] 33. Chronicle focus glow
  - [x] 33.1 Pure glow envelope and focus state
    - Pure `glowEnvelope(elapsedMs, reducedMotion)`: 3 gentle pulses then a fade to 0 by 3 s; steady then fading after 3 s under Reduced_Motion; a small store holding the focused Citizen and start time that starts only on a Chronicle focus and ends on click of that Citizen, selecting another, or a camera move away
    - _Requirements: 29.1, 29.3, 29.4, 29.5_
  - [x] 33.2 Rim glow in the instanced citizen shader
    - Per-instance attribute or uniform for the focused instance and start time in the existing instanced Citizen shader; warm gold in Cozy, pale red in Cursed; no new mesh, light or material; draw calls stay 199 / 200 and `tests/web/draw-budget.test.ts` passes unchanged; nothing allocated per frame
    - _Requirements: 29.1, 29.2, 29.6_
  - [x] 33.3 Write tests for the Chronicle focus glow
    - The envelope as a pure function (3 pulses, 0 by 3 s, steady under Reduced_Motion), starts only on a Chronicle focus, ends on select or camera move, draw calls unchanged
    - _Requirements: 29.1, 29.3, 29.4, 29.5, 29.6_
- [x] 34. Castle focus, dark scroll Chronicle and haunted buttons
  - [x] 34.1 Castle focus for story entries
    - Clicking a `first_prompt` entry with no changed file of its own, or a `finished` entry, focuses the camera on the Castle tile and starts no glow; entry text and Evidence_Line unchanged; a first-change `first_prompt` still focuses and glows its file's house; tests for both cases
    - _Requirements: 30.1, 30.2_
  - [x] 34.2 Chronicle panel as a dark scroll
    - Visual restyle only: rolled-up dark scroll with a red wax seal when collapsed; near-black vellum (#1c140d to #2a1d12), burnt edges, CSS-gradient wooden rollers and candle-gold Caveat ink when open; body scrolls on its own; unrolls downward in about 600 ms and "Hide" rolls it back up, instant under Reduced_Motion; labels, aria attributes, keyboard, open and close logic, content and the first-entry auto-open unchanged
    - _Requirements: 30.3, 30.4, 30.5_
  - [x] 34.3 Haunted buttons, stats card and hover cards
    - Restyle `.hc-btn` in `theme.css` (dark weathered wood, iron or bronze edge, parchment-gold Caveat, breathing ember hover glow except under Reduced_Motion, lit-candle pressed state, visible focus ring); restyle the stats card and hover cards to match
    - _Requirements: 30.6_
  - [x] 34.4 Contrast and regression checks
    - All text at least 4.5:1; update `theme.ts` constants and contrast tests deliberately with the measured ratios in comments; existing chronicle-panel, toggles, intro, settings-menu and director-keys tests pass with only colour assertions changed; no 3D scene change, draw calls unchanged
    - _Requirements: 30.5, 30.7, 30.8_
- [x] 35. Demo pacing
  - [x] 35.1 Give each story beat time to play
    - Raise `MAX_GAP_MS` in `src/demo/recordingPlayer.ts` from 2000 to 8000 so the real recording (10 frames) no longer replays in about 18 s and the curse fog, first lightning, fever spread, tombstone and dawn have time to play; `fitTimeline` is otherwise unchanged (`targetMs` 180 s, `minFrameMs` 300, never slow motion); `src/demo/recording.json` is not changed
    - Update the text that said 2 s (requirement 19.8, design, `src/demo/README.md`, tasks 23.7 and 23.8) and the tests that pin 2 s, deliberately
    - Add a test that the committed `recording.json` plays between 60 s and 180 s with the shipped `FIT` options
    - _Requirements: 19.3, 19.8, 19.9_
## Notes

- Tasks marked with `*` are optional tests and can be skipped for a faster MVP; implementation tasks are required
- Each task references granular requirement numbers; each property test names its design property number
- Core stays pure: time is injected through `EngineCtx.nowMs`, and `tests/core-purity.test.ts` enforces it
- The MCP_Server and hook are thin HTTP clients of the single village server
- This plan covers design and planning only; start work by opening this file and choosing "Start task" on a task
- Look and feel (task 9): pure mapper, view model, scenery, and quality controller are tested in Node; the scene is checked by builder smoke tests and by a person comparing the running Village with `tests/visual/CHECKLIST.md`
- Requirement 19.2 is met by the committed real recording in `src/demo/recording.json`, recorded from a real session of this repo with `haunted-chronicle record` (two takes on the same running village, joined). The conditional test in task 18.6 checks the full arc
- Task 19: the demo is deployed by Vercel from `vercel.json`; GitHub Actions only runs CI (`.github/workflows/ci.yml`)
- Task 15.5 uses `--relative` so the committed hook and MCP entries contain no machine-specific paths

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.2", "2.3", "3.1"] },
    { "id": 4, "tasks": ["3.2", "3.3", "3.4", "3.5"] },
    { "id": 5, "tasks": ["3.6"] },
    { "id": 6, "tasks": ["3.7", "3.8", "3.9", "3.10"] },
    { "id": 7, "tasks": ["4"] },
    { "id": 8, "tasks": ["5.1"] },
    { "id": 9, "tasks": ["5.2", "5.3", "5.4", "5.7"] },
    { "id": 10, "tasks": ["5.5", "5.16"] },
    { "id": 11, "tasks": ["5.6", "5.8", "5.9", "5.10", "5.11", "5.12", "5.13", "5.14"] },
    { "id": 12, "tasks": ["5.15"] },
    { "id": 13, "tasks": ["6"] },
    { "id": 14, "tasks": ["7.1"] },
    { "id": 15, "tasks": ["7.2"] },
    { "id": 16, "tasks": ["7.3"] },
    { "id": 17, "tasks": ["7.4"] },
    { "id": 18, "tasks": ["7.5"] },
    { "id": 19, "tasks": ["7.6", "7.7", "7.8", "7.9"] },
    { "id": 20, "tasks": ["7.10"] },
    { "id": 21, "tasks": ["8"] },
    { "id": 22, "tasks": ["9.1", "9.5", "9.7", "9.8"] },
    { "id": 23, "tasks": ["9.2", "9.3", "9.6", "9.9"] },
    { "id": 24, "tasks": ["9.4", "9.10", "9.13", "9.14", "9.15", "9.16", "9.17", "9.18"] },
    { "id": 25, "tasks": ["9.11", "9.12"] },
    { "id": 26, "tasks": ["9.19"] },
    { "id": 27, "tasks": ["9.20", "9.21"] },
    { "id": 28, "tasks": ["10.1"] },
    { "id": 29, "tasks": ["10.2"] },
    { "id": 30, "tasks": ["10.3"] },
    { "id": 31, "tasks": ["11.1"] },
    { "id": 32, "tasks": ["11.2", "11.4"] },
    { "id": 33, "tasks": ["11.3", "11.5"] },
    { "id": 34, "tasks": ["12.1"] },
    { "id": 35, "tasks": ["12.2", "12.5"] },
    { "id": 36, "tasks": ["12.3", "12.6", "12.7", "12.8"] },
    { "id": 37, "tasks": ["12.4", "12.9"] },
    { "id": 38, "tasks": ["13.1"] },
    { "id": 39, "tasks": ["14.1"] },
    { "id": 40, "tasks": ["14.2", "14.6"] },
    { "id": 41, "tasks": ["14.3", "14.7"] },
    { "id": 42, "tasks": ["14.4", "14.5"] },
    { "id": 43, "tasks": ["14.8"] },
    { "id": 44, "tasks": ["15.1"] },
    { "id": 45, "tasks": ["15.2", "15.3"] },
    { "id": 46, "tasks": ["15.4", "15.5", "15.6"] },
    { "id": 47, "tasks": ["16"] },
    { "id": 48, "tasks": ["17.1", "17.5", "17.6", "17.7", "17.8", "17.9", "17.10"] },
    { "id": 4800, "tasks": ["17.11"] },
    { "id": 4801, "tasks": ["17.12"] },
    { "id": 49, "tasks": ["17.2", "17.3"] },
    { "id": 50, "tasks": ["17.4"] },
    { "id": 51, "tasks": ["18.1"] },
    { "id": 52, "tasks": ["18.2", "18.3", "18.5"] },
    { "id": 53, "tasks": ["18.4", "18.6"] },
    { "id": 54, "tasks": ["19.1"] },
    { "id": 55, "tasks": ["19.2", "19.3"] },
    { "id": 56, "tasks": ["19.4", "19.5", "19.6", "19.7"] },
    { "id": 57, "tasks": ["20.1"] },
    { "id": 58, "tasks": ["20.2", "21.1"] },
    { "id": 59, "tasks": ["21.2", "22.1"] },
    { "id": 5900, "tasks": ["22.3"] },
    { "id": 60, "tasks": ["22.2"] },
    { "id": 61, "tasks": ["23.1"] },
    { "id": 62, "tasks": ["23.2", "23.3"] },
    { "id": 6201, "tasks": ["23.4"] },
    { "id": 6202, "tasks": ["23.5"] },
    { "id": 6203, "tasks": ["23.6", "23.7"] },
    { "id": 6204, "tasks": ["23.8", "23.9"] },
    { "id": 6205, "tasks": ["23.10"] },
    { "id": 6206, "tasks": ["23.11", "23.12"] },
    { "id": 6207, "tasks": ["23.13", "23.14"] },
    { "id": 6208, "tasks": ["23.15"] },
    { "id": 6209, "tasks": ["23.16"] },
    { "id": 6210, "tasks": ["23.17"] },
    { "id": 6211, "tasks": ["23.18"] },
    { "id": 6212, "tasks": ["23.19"] },
    { "id": 6213, "tasks": ["23.20", "23.21"] },
    { "id": 6214, "tasks": ["23.22"] },
    { "id": 6215, "tasks": ["23.23"] },
    { "id": 6216, "tasks": ["23.24"] },
    { "id": 6217, "tasks": ["23.25"] },
    { "id": 6218, "tasks": ["23.26"] },
    { "id": 6219, "tasks": ["23.27"] },
    { "id": 63, "tasks": ["24.1", "24.2", "24.3"] },
    { "id": 64, "tasks": ["25.1"] },
    { "id": 65, "tasks": ["25.2"] },
    { "id": 66, "tasks": ["25.3"] },
    { "id": 67, "tasks": ["26"] },
    { "id": 68, "tasks": ["27.1"] },
    { "id": 69, "tasks": ["27.2", "27.3"] },
    { "id": 70, "tasks": ["27.4"] },
    { "id": 71, "tasks": ["27.5"] },
    { "id": 72, "tasks": ["28.1", "28.2"] },
    { "id": 73, "tasks": ["28.3"] },
    { "id": 74, "tasks": ["28.4", "28.5"] },
    { "id": 75, "tasks": ["28.6"] },
    { "id": 76, "tasks": ["29.1", "29.2"] },
    { "id": 77, "tasks": ["29.3"] },
    { "id": 78, "tasks": ["29.4"] },
    { "id": 79, "tasks": ["29.5"] },
    { "id": 80, "tasks": ["30.1", "30.2"] },
    { "id": 81, "tasks": ["30.3"] },
    { "id": 82, "tasks": ["30.4", "30.5"] },
    { "id": 83, "tasks": ["30.6"] },
{ "id": 84, "tasks": ["31.1", "31.2"] },
{ "id": 85, "tasks": ["31.3", "31.4"] },
{ "id": 86, "tasks": ["31.5"] },
{ "id": 87, "tasks": ["32.1"] },
{ "id": 88, "tasks": ["32.2"] },
{ "id": 89, "tasks": ["33.1"] },
{ "id": 90, "tasks": ["33.2"] },
{ "id": 91, "tasks": ["33.3"] },
{ "id": 92, "tasks": ["34.1"] },
{ "id": 93, "tasks": ["34.2"] },
{ "id": 94, "tasks": ["34.3"] },
{ "id": 95, "tasks": ["34.4"] },
{ "id": 96, "tasks": ["35.1"] }
  ]
}
```
