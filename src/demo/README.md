# Demo recording

> **Placeholder.** `recording.json` in this folder is a one-frame placeholder
> (project name `PLACEHOLDER - record a real session`, one fake file
> `PLACEHOLDER.md`). It is not a real session. The hosted demo shows this
> placeholder until the file is replaced. It is hosted on Vercel at https://haunted-chronicle.vercel.app/.

This placeholder does **not** satisfy requirement 19.2. That requirement stays
open until a real recording is committed.

Playback compresses idle gaps: a gap between frames longer than 2 s plays in 2 s (the player and core still use the recorded times), and `record` writes the version 2 format (a full Snapshot every 100 frames, diffs in between), which `parseRecording` reads alongside version 1.

## Making the real recording

Run the village, work with Kiro through the whole story (cozy, JINX, cursed,
healing, "It is finished"), then record the session:

```sh
haunted-chronicle record --out src/demo/recording.json
```

Commit the resulting file. See the Notes section of
`.kiro/specs/haunted-chronicle/tasks.md`.

**Practical note:** if `--out` points inside the watched project, the record
command sees its own output file appear and records a frame for it. Record to a
path outside the project (or into a gitignored folder such as `.haunted/`), then
copy the file to `src/demo/recording.json` afterwards:

```sh
haunted-chronicle record --out /tmp/recording.json
cp /tmp/recording.json src/demo/recording.json
```
