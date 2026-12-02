# Tech Stack

## Stack

- **Language:** TypeScript 7, ESM (`"type": "module"`), Node `>=20.19` (`engines`). CI runs Node 22.
- **Packaging:** one npm package, `haunted-chronicle`, with one bin (`haunted-chronicle` -> `dist/cli.js`). `files` ships `dist` and `public/models/kit.glb`.
- **Core:** `src/core` is pure and isomorphic. No `node:*`, DOM, react, three, or R3F imports. No `Date.now`, `new Date(`, `performance.now`, `Math.random`, or `process.`. Time comes from an injected clock (`ctx.nowMs`). Imported through the `@core/*` alias. Purity is enforced by `tests/core-purity.test.ts` only. ESLint is skipped because `@typescript-eslint` does not support TypeScript 7 yet.
- **Village (browser):** React 19, React Three Fiber 9 with drei, `@react-three/postprocessing` and three. Models load from `/models/kit.glb`. Fonts come from `@fontsource` (bundled, no remote requests). Built with Vite 7.
- **Scanner:** chokidar 5, `ignore` for `.gitignore`, es-module-lexer for imports. At most 300 files (`MAX_FILES` in `src/server/scanner/walk.ts`); the rest are counted in `omittedFileCount`.
- **MCP:** `@modelcontextprotocol/sdk` over stdio. Logs go to stderr only. The MCP server is a thin HTTP client of the village server. Tools: `whats_haunting`, `world_status`, `declare_finished`.
- **Build:** tsup for the Node entries, Vite for the web app and the hosted demo.
- **Tests:** Vitest 3 and fast-check. Property tests run at least 100 iterations and carry a `// Feature: haunted-chronicle, Property {n}: ...` comment.
- **Hosted demo:** Vercel, https://haunted-chronicle.vercel.app/ (base `/`, configured in `vercel.json`, output `dist/demo`). Vercel Web Analytics is injected only in Vercel builds.
- **CI:** `.github/workflows/ci.yml` (push and pull request, Ubuntu, Node 22): `npm ci`, `npm test`, `npm run test:e2e`, `npm run build`, `npm run check:demo` (with `DEMO_BASE=/`).

## CLI

`haunted-chronicle [command] [options]` (no command means `start`; `--help`, `-h` or `help` prints usage).

| Command | Options | Purpose |
| --- | --- | --- |
| `start` | `--port <n>`, `--no-open`, `--fresh` | Start the village server on 127.0.0.1 (default port 4173, then the next free one; `--port` fails if busy). `--fresh` ignores the saved story. |
| `mcp` | | MCP stdio server |
| `hook` | | Send the prompt signal (Kiro Prompt Submit hook) |
| `record` | `--out <path>` (required), `--duration <seconds>` | Record a session for the demo |
| `config` | `hook`, `mcp` | Print the hook or MCP configuration |
| `init` | `--dir <path>`, `--relative` | Write `.kiro/hooks/haunted-chronicle.json` and `.kiro/settings/mcp.json` (merged, not overwritten). `--relative` writes `node ./dist/cli.js` commands. |

## Browser overrides and quality

- Quality tiers: `high`, `medium`, `low`, `off` (pixel ratio cap 1.5 for high, 1 for the others). Chosen in Settings or with `?quality=`.
- Adaptive quality: after 3 s below 25 fps the controller steps down one degrade level (SSAO off, then tilt-shift off, then half the fog, rain and splash particles). It never steps back up in a session. The current level shows in Settings. `?adaptive=0` turns it off.
- `?rain=0..1` overrides rain strength. `?adaptive=0` and the draw-call readout are for localhost only and absent from the demo build.
- Sound is synthesized with Web Audio (no audio files) and off by default.

## Commands (from `package.json`)

| Command | Purpose |
| --- | --- |
| `npm run build` | Build node, web, and demo |
| `npm run build:node` | tsup build of `src/cli`, `src/server`, `src/mcp` to `dist` |
| `npm run build:web` | Vite build of the Village to `dist/web` |
| `npm run build:demo` | Vite build of the hosted demo to `dist/demo` |
| `npm run check:demo` | Check the demo output: base path, `kit.glb`, bundled recording, no cross-origin URLs |
| `npm test` | `vitest --run --project unit`: unit and property tests |
| `npm run test:e2e` | Builds node and web if `dist/` is missing or older than `src/`, then runs `tests/e2e` |
| `npm run lint` | `tsc --noEmit` |
| `npm run prepare` | `build:node` and `build:web` (runs on install from git) |

## Conventions

- Runtime `dependencies` hold only what `dist` needs. React, R3F, three, and Vite are devDependencies.
- The server binds to `127.0.0.1` only and makes no remote network calls.
- `src/server`, `src/mcp`, `src/cli`, `src/web`, and `src/demo` depend on `src/core` and not on one another (see structure.md for the exceptions).
- Per-frame scene code avoids allocation (`tests/web/perf-pass2.test.ts` measures it).
