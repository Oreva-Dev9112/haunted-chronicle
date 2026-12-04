# Haunted Chronicle

Haunted Chronicle is a local tool that turns a code project into a 3D village in your browser. Every file is a house with a citizen. Every folder is a district. Unticked tasks in your Kiro specs (`.kiro/specs/*/tasks.md`) make districts dark. Failing Vitest tests make the failing code sick, and the sickness spreads to every file that imports it. Text that looks like a secret becomes a grave in the file's yard. A deleted file leaves a tombstone. A rule-based Chronicler (templates only, no AI model) writes short entries about what really happened. When problems are fixed, the village heals.

For people building with AI agents who lose track of what the agent broke, what's unfinished and what's risky.

Built with Kiro for Kiroween.

## Live demo

Demo video (2:13): https://youtu.be/NoM5qRSKA-s

The opening scene (the boats and the title) is AI-generated from frames of the real app. Everything after it is real screen recording.

https://haunted-chronicle.vercel.app/

The hosted demo replays a real recorded session of this repo: the cozy start, the curse, a failing test spreading sickness to about 170 houses, a secret found in a scratch file, the file deleted into a tombstone, healing, the last task ticked, and "It is finished".

Recording the demo: run the village, work through the whole story, then record it. Record to a path outside the project, because the recorder would otherwise capture its own output file. Then copy it in:

```sh
haunted-chronicle record --out /tmp/recording.json
cp /tmp/recording.json src/demo/recording.json
```

Use `--duration <seconds>` to stop on a timer, or press Ctrl+C. More detail is in [src/demo/README.md](src/demo/README.md).

## Quick start

Requires Node 20.19 or newer.

```sh
git clone https://github.com/Oreva-Dev9112/haunted-chronicle.git
cd haunted-chronicle
npm install
npm run build
npm link
```

Then, inside your own project:

```sh
haunted-chronicle init
haunted-chronicle start
```

`init` writes `.kiro/hooks/haunted-chronicle.json` and `.kiro/settings/mcp.json`. They point at the `dist/cli.js` of your clone by absolute path. `start` serves the village on `http://127.0.0.1:4173/` and opens it in your browser. If that port is busy, it uses the next free port and prints the URL.

Useful options:

- `haunted-chronicle start --port <n>` binds that port and fails if it is busy.
- `haunted-chronicle start --no-open` does not open the browser.
- `haunted-chronicle start --fresh` ignores the saved story in `.haunted/state.json` and starts cozy.
- `haunted-chronicle --help` lists all commands: `start`, `mcp`, `hook`, `record`, `config`, `init`.

`npm install` already runs the `prepare` script, which builds the Node entries and the village web app into `dist/`. `npm run build` does the same and also builds the hosted demo.

The server binds to `127.0.0.1` only and makes no calls to remote services.

## Using it with Kiro

**Prompt hook.** `init` creates `.kiro/hooks/haunted-chronicle.json`. It runs `haunted-chronicle hook` (as `node <path>/dist/cli.js hook`) on each prompt submit. The village starts cozy. The first prompt you send, or the first change to a tracked file, triggers the JINX once and the village turns cursed.

**MCP server.** `init` creates `.kiro/settings/mcp.json`, which runs `haunted-chronicle mcp` over stdio. It talks to the running village server and offers three tools:

- `whats_haunting` lists real problems, one `path:line` per item: failing code, files made sick by imports, possible secrets (pattern and line, never the value) and unticked tasks. It also makes the Chronicler orb spotlight the root cause in the village.
- `world_status` returns the phase, counts of files, districts, freed districts, sick citizens, unticked tasks and secret findings, and the finished flag.
- `declare_finished` never sets the flag. It tells you to press the button yourself, or says that you already did.

The server also offers a prompt, `whats-haunting-my-world`. You can simply ask Kiro: "What's haunting my world?"

Only the user can declare the project finished. The "It is finished" button appears on the village page only when every required task is ticked, no citizen is sick, no secret is found and the village is cursed. If a problem returns later, the flag clears.

If the village server is not running, the MCP tools report an error. They do not answer from cached data.

## How Kiro built it

The project was built from a spec in [`.kiro/specs/haunted-chronicle/`](.kiro/specs/haunted-chronicle/):

- `requirements.md`: 30 requirements.
- `design.md`: the architecture and the numbered correctness properties.
- `tasks.md`: 35 top-level tasks (all ticked) and 198 sub-tasks. Of the sub-tasks, 169 are ticked, 29 are optional test tasks marked with `*` and left unticked, and none are still open.

Other Kiro files, all under [`.kiro/`](.kiro/):

- `steering/product.md`: what the tool is and the rules that must always hold (the world never lies, only the user declares it finished).
- `steering/tech.md`: the stack, commands and conventions.
- `steering/structure.md`: the directory layout, who may import what, and test file naming.
- `steering/chronicler.md`: the Chronicler's voice. It is included only when you work on `src/core/chronicle.ts`, `src/core/events.ts` or the Chronicle panel (`fileMatch`).
- `hooks/haunted-chronicle.json`: the prompt hook described above.
- `settings/mcp.json`: the MCP server described above.

Tests: 1144 unit and property tests in 127 files (`npm test`), plus 2 end-to-end tests (`npm run test:e2e`). 16 of the files are fast-check property tests named `pNN-*.test.ts`, one design property each.

## What you will see

The village starts cozy: daylight, bright colours, happy faces, and a welcome title. It hides all problems.

![The cozy village in daylight](docs/cozy.jpg)

The first sign of work triggers a flash and the word JINX. Then the village turns cursed: night, rain and dark clouds, under the title "Nevermerge". The real state shows at once. Sick houses and districts glow red, and the citizens look scared or ill. The Chronicler orb watches the village, zaps what is wrong and flies to the root cause when Kiro asks. The Chronicle panel lists its entries, each with a line of evidence naming a real file.

![The cursed village at night, with rain and the orb](docs/cursed.jpg)

Secrets appear as cracked graves in the file's yard. A grave card shows only the path and line, never the value. When a file is deleted, its citizen rises as a ghost, its house sinks and a headstone rises. Click it to see its card. The headstone stays across restarts until the file is created again.

![A tombstone for a deleted file](docs/tombstone.jpg)

A district with all tasks ticked, no sick citizens and no graves is freed and gets lanterns. When everything is clean, the "It is finished" button turns on. If you press it, dawn breaks.

The "Preview: Cozy / Cursed" control in Settings only changes the presentation. It never changes the real state, and the MCP tools always use the real state.

## Known limits

- Path aliases are read from `compilerOptions.paths` in `tsconfig.json` or `jsconfig.json`. A `tsconfig` `extends` chain is not followed.
- Only JS and TS imports are understood: `.js`, `.jsx`, `.ts` and `.tsx` files, with the module syntax that es-module-lexer handles.
- Only Vitest test runs are supported.
- The village shows at most 300 files. The rest are counted in `omittedFileCount` and not drawn.
- Performance: about 44 fps on High quality at 1536x1152 on an Intel UHD 630. Adaptive quality steps down when the frame rate falls below 25 fps.
- `dist/` is not in git. After cloning you must build it (`npm install` runs `prepare`, which builds the Node entries and the web app; `npm run build` also builds the demo).
- Sound is mostly recorded files: the rain loop, the thunder, a zap on each strike, a scream at the curse and eight Chronicler voice lines. Only the wind and the bell are synthesized with Web Audio, plus a synthesized thunder that plays until the recorded thunder has loaded. It is off by default.

## Licence and credits

Released under the MIT licence, see [LICENSE](LICENSE). Third-party assets and fonts are listed in [CREDITS.md](CREDITS.md).

The Chronicler's voice was made with ElevenLabs (Starter plan, commercial licence).

The sound effects (the zap on each strike and the scream at the curse) were also made with ElevenLabs sound effects.
