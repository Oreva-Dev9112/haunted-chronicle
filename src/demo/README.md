# Demo recording

`recording.json` in this folder is a real recorded session of this repo, replayed by the hosted demo at https://haunted-chronicle.vercel.app/. It covers the cozy start, the curse, a failing test spreading sickness to about 170 houses, a secret found in a scratch file, the file deleted into a tombstone, healing, the last task ticked, and "It is finished". It was recorded in two takes on the same running village and joined. Requirement 19.2 is met by this recording.

Playback compresses idle gaps: a gap between frames longer than 8 s plays in 8 s (the player and core still use the recorded times), and `record` writes the version 2 format (a full Snapshot every 100 frames, diffs in between), which `parseRecording` reads alongside version 1.

## Recording the demo

Run the village, work with Kiro through the whole story (cozy, JINX, cursed,
healing, "It is finished"), then record the session:

```sh
haunted-chronicle record --out src/demo/recording.json
```

Commit the resulting file (replacing the existing one). See the Notes section of
`.kiro/specs/haunted-chronicle/tasks.md`.

**Practical note:** if `--out` points inside the watched project, the record
command sees its own output file appear and records a frame for it. Record to a
path outside the project (or into a gitignored folder such as `.haunted/`), then
copy the file to `src/demo/recording.json` afterwards:

```sh
haunted-chronicle record --out /tmp/recording.json
cp /tmp/recording.json src/demo/recording.json
```
