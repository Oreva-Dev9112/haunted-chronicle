// The Chronicler: rule-based gothic entries for real Events (req 14.x, 15.9, 21.8).
// Templates only, no AI model. Pure: time arrives as `event.atMs` and `ctx.nowMs`; no clock is read.
import { citizenSeed } from "./hash";
import { ROOT_FOLDER } from "./layout";
import type { ChronicleEntry, Event, EventType, OpenGroup, WorldState } from "./types";

export interface ChronicleCtx {
  nowMs: number;
}

/** Same-type Events within this many ms of a group's anchor `atMs` share one entry (req 14.7). */
export const GROUP_WINDOW_MS = 3000;
export const MAX_ENTRY_WORDS = 30;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// --- Text helpers ---------------------------------------------------------------------------

// Pictographs plus emoji components: flag letters, skin tones, ZWJ, keycap, variation selectors,
// and the tag characters of subdivision flags (U+E0020..U+E007F).
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D\u20E3\uFE0E\uFE0F\u{E0020}-\u{E007F}]/gu;

export function countWords(text: string): number {
  const t = text.trim();
  return t === "" ? 0 : t.split(/\s+/).length;
}

export function hasEmoji(text: string): boolean {
  return new RegExp(EMOJI.source, "u").test(text);
}

/** A name from the project as one word with no emoji, so it cannot break the text rules. */
function oneWord(raw: string, fallback: string): string {
  const w = raw.replace(EMOJI, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "");
  return w === "" ? fallback : w;
}

const baseName = (path: string): string => oneWord(path.slice(path.lastIndexOf("/") + 1), "a nameless house");

function districtName(id: string): string {
  return id === ROOT_FOLDER ? "the village square" : `the ${oneWord(id.slice(id.lastIndexOf("/") + 1), "nameless")} quarter`;
}

/** Final guard for req 14.2 and 14.3. Templates are written well under the limit. */
function fit(text: string): string {
  const clean = text.replace(EMOJI, "").replace(/\s+/g, " ").trim();
  const words = clean.split(" ");
  return words.length <= MAX_ENTRY_WORDS ? clean : words.slice(0, MAX_ENTRY_WORDS).join(" ");
}

// --- Templates ------------------------------------------------------------------------------

/** `subject` is the named file basename, spec name, or district. */
type Template = (subject: string) => string;

interface Family {
  variants: Template[];
  /** Sentence appended when a group represents more than one event. */
  others: (k: number) => string;
}

const many = (k: number, one: string, more: string): string => (k === 1 ? one : more.replace("#", String(k)));

const FAMILIES: Record<EventType, Family> = {
  first_prompt: {
    variants: [
      () => "You spoke, and the sky went black. The bells of Nevermerge rang once. I opened my book.",
      () => "A voice from beyond the walls. The sun fell, and I took my throne above the Castle.",
    ],
    others: () => "",
  },
  citizen_sick: {
    variants: [
      (s) => `${s} reached for something and found nothing there. Now it burns with fever.`,
      (s) => `A cry rose in the night, and ${s} took ill.`,
      (s) => `${s} stopped answering its door. The fever came quickly.`,
    ],
    others: (k) => many(k, "One other fell beside it.", "# others fell beside it."),
  },
  sickness_spread: {
    variants: [
      (s) => `The fever crept along the roads and into ${s}.`,
      (s) => `${s} drank from a poisoned well. It trusted the wrong neighbour.`,
      (s) => `The sickness found ${s} through the threads that bind them.`,
    ],
    others: (k) => many(k, "One more house went red.", "# more houses went red."),
  },
  citizen_healed: {
    variants: [
      (s) => `You gave ${s} a way out. It opened its eyes and remembered nothing.`,
      (s) => `The fever left ${s} before dawn. The candles burn a little brighter.`,
      (s) => `${s} rose from its bed. I marked the page and waited.`,
    ],
    others: (k) => many(k, "One other woke as well.", "# others woke as well."),
  },
  secret_found: {
    variants: [
      (s) => `You left a key under the mat of ${s}. I saw you. Something always finds it.`,
      (s) => `A secret lies buried in the yard of ${s}. A stone now marks the spot.`,
      (s) => `${s} whispers what it should not know. A gravestone rose in its yard.`,
    ],
    others: (k) => many(k, "One other yard grew a stone.", "# other yards grew stones."),
  },
  secret_removed: {
    variants: [
      (s) => `The key is gone from under the mat of ${s}. The stone is cracking.`,
      (s) => `The gravestone in the yard of ${s} sank into the earth.`,
      (s) => `${s} forgot its secret. Stones remember longer than you do.`,
    ],
    others: (k) => many(k, "One other stone fell too.", "# other stones fell too."),
  },
  district_freed: {
    variants: [
      (s) => `Lanterns were lit in ${s}. The little ones stood up from their prayers.`,
      (s) => `The curse lifted from ${s}. I felt my chair grow colder.`,
      (s) => `Light came back to ${s}. No fever, no stones, no work left undone.`,
    ],
    others: (k) => many(k, "One other quarter was freed.", "# other quarters were freed."),
  },
  task_ticked: {
    variants: [
      (s) => `A task of ${s} is done. One small corner grew lighter. I am very good at waiting.`,
      (s) => `You crossed out a line in the book of ${s}. The darkness drew back a step.`,
      (s) => `One promise of ${s} was kept. The rest remain.`,
    ],
    others: (k) => many(k, "One more was kept.", "# more were kept."),
  },
  citizen_born: {
    variants: [
      (s) => `${s} came into the dark, carrying a little light. It did not ask why.`,
      (s) => `A new house rose in the night. They call it ${s}.`,
      (s) => `${s} was born. It built its walls fast, as if it knew something.`,
    ],
    others: (k) => many(k, "Another came with it.", "# more came with it."),
  },
  citizen_died: {
    variants: [
      (s) => `${s} is gone. No one heard it go. A stone stands where it lived.`,
      (s) => `The house of ${s} fell silent and crumbled. The others walk around its grave.`,
      (s) => `${s} was taken in the night. Only a tombstone remains.`,
    ],
    others: (k) => many(k, "Another went with it.", "# others went with it."),
  },
  finished: {
    variants: [
      () => "\"It is finished,\" you said. And it was. I close the book now. The sun comes in.",
    ],
    others: () => "",
  },
};

/** The `first_prompt` text when the first change to a tracked house, not a prompt, cursed the village (req 8.1). */
const FIRST_TOUCH: Template = (s) =>
  `You touched ${s}, and the sky went black. The bells of Nevermerge rang once. I opened my book.`;

/** Placeholder for the substituted name in `templateTexts()`. */
export const SUBJECT_SLOT = "{subject}";

/**
 * Every raw template string, with the name slot left as `SUBJECT_SLOT` and the "others" sentence
 * rendered for one and for several. Used to check the Chronicler's voice (task 12.9).
 */
export function templateTexts(): string[] {
  const out: string[] = [];
  for (const family of Object.values(FAMILIES)) {
    for (const v of family.variants) out.push(v(SUBJECT_SLOT));
    for (const k of [1, 2]) {
      const t = family.others(k);
      if (t !== "") out.push(t);
    }
  }
  out.push(FIRST_TOUCH(SUBJECT_SLOT));
  return out;
}

// --- Evidence -------------------------------------------------------------------------------

interface Resolved {
  path: string;
  line?: number;
  detail?: string;
  /** What the text names: a file basename, spec name, or district. */
  subject: string;
  /** Fixed variant for events with no file of their own (first_prompt, finished). */
  fixedVariant: boolean;
  /** Replaces the family's variants (the first-change JINX). */
  variant?: Template;
}

/** Lowest `citizenSeed`, ties by path. */
function lowestSeed(paths: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestSeed = 0;
  for (const p of paths) {
    const s = citizenSeed(p);
    if (best === undefined || s < bestSeed || (s === bestSeed && cmp(p, best) < 0)) {
      best = p;
      bestSeed = s;
    }
  }
  return best;
}

/**
 * The Evidence_Line of one event against `world`, or null when it has no real file (req 14.4, 14.8).
 * A "citizen died" path must have been seen this session; every other path must be a current
 * File_Node, so a deleted path is named only by a "citizen died" entry (req 21.8).
 */
function resolve(e: Event, world: WorldState, current: ReadonlySet<string>, ever: ReadonlySet<string>): Resolved | null {
  const live = (path: string, rest: Omit<Resolved, "path">): Resolved | null =>
    current.has(path) && ever.has(path) ? { path, ...rest } : null;
  switch (e.type) {
    case "citizen_died":
      return ever.has(e.path) ? { path: e.path, detail: "deleted", subject: baseName(e.path), fixedVariant: false } : null;
    case "citizen_born":
      return live(e.path, { detail: "created", subject: baseName(e.path), fixedVariant: false });
    case "citizen_sick":
      return live(e.path, { detail: "sick", subject: baseName(e.path), fixedVariant: false });
    case "sickness_spread":
      return live(e.path, { detail: `sick by import of ${e.fromPath}`, subject: baseName(e.path), fixedVariant: false });
    case "citizen_healed":
      return live(e.path, { detail: "healed", subject: baseName(e.path), fixedVariant: false });
    case "secret_found":
      return live(e.path, { line: e.line, detail: "secret found", subject: baseName(e.path), fixedVariant: false });
    case "secret_removed":
      return live(e.path, { detail: "secret removed", subject: baseName(e.path), fixedVariant: false });
    case "task_ticked":
      return live(`.kiro/specs/${e.specName}/tasks.md`, {
        line: e.line,
        detail: "task ticked",
        subject: oneWord(e.specName, "the spec"),
        fixedVariant: false,
      });
    case "district_freed": {
      const path = lowestSeed(world.citizens.filter((c) => c.districtId === e.districtId).map((c) => c.path));
      return path === undefined
        ? null
        : live(path, { detail: `district ${e.districtId} freed`, subject: districtName(e.districtId), fixedVariant: false });
    }
    case "first_prompt":
      // A first-change JINX names the changed house while it still stands; a removed one falls
      // back to the Castle anchor, still told as a touch.
      if (e.path !== undefined) {
        const touched = live(e.path, { detail: "the Castle: first change", subject: baseName(e.path), fixedVariant: true, variant: FIRST_TOUCH });
        if (touched !== null) return touched;
        const path = lowestSeed(current);
        return path === undefined
          ? null
          : live(path, { detail: `the Castle: first change, ${e.path} removed`, subject: "the village", fixedVariant: true, variant: FIRST_TOUCH });
      }
    // falls through
    case "finished": {
      // No file of its own: anchored on the Castle, named through a real current file.
      const path = lowestSeed(current);
      const detail = e.type === "first_prompt" ? "the Castle: first prompt" : "the Castle: declared finished";
      return path === undefined ? null : live(path, { detail, subject: "", fixedVariant: true });
    }
  }
}

/** One entry for a closed group, or null when none of its events has a real file (req 14.8). */
function closeGroup(group: OpenGroup, world: WorldState, current: ReadonlySet<string>, ever: ReadonlySet<string>): ChronicleEntry | null {
  const first = group.events[0];
  if (first === undefined) return null;
  let rep: Resolved | null = null;
  let repSeed = 0;
  for (const e of group.events) {
    const r = resolve(e, world, current, ever);
    if (r === null) continue;
    const s = citizenSeed(r.path);
    if (rep === null || s < repSeed || (s === repSeed && cmp(r.path, rep.path) < 0)) {
      rep = r;
      repSeed = s;
    }
  }
  if (rep === null) return null;
  const family = FAMILIES[group.type];
  const variant = rep.variant ?? family.variants[rep.fixedVariant ? 0 : repSeed % family.variants.length]!;
  const k = group.events.length - 1;
  const text = fit(k > 0 ? `${variant(rep.subject)} ${family.others(k)}` : variant(rep.subject));
  const evidence: ChronicleEntry["evidence"] = { path: rep.path };
  if (rep.line !== undefined) evidence.line = rep.line;
  if (rep.detail !== undefined) evidence.detail = rep.detail;
  return { seq: first.seq, atMs: first.atMs, eventType: group.type, text, evidence, representedCount: group.events.length };
}

/**
 * Pure Chronicle reducer (req 14.1, 14.7, 15.9). Phase-blind: it always runs on the real history.
 * 1. Events in `seq` order join the open group of their type, or open a new group anchored at their
 *    `atMs` when none exists or they fall more than 3000 ms after the anchor (the old group closes).
 * 2. Afterwards every group with `ctx.nowMs - anchorAtMs >= 3000` closes. Call with `events = []`
 *    on a timer so quiet groups close.
 * Events with no real file are dropped and produce no entry (req 14.4, 14.8).
 */
export function reduceChronicle(world: WorldState, events: readonly Event[], ctx: ChronicleCtx): WorldState {
  const current = new Set(world.citizens.map((c) => c.path));
  const ever = new Set(world.everSeenPaths);
  const open = new Map<EventType, OpenGroup>();
  for (const g of world.chronicleOpen) open.set(g.type, { ...g, events: [...g.events] });
  const closed: ChronicleEntry[] = [];
  const emit = (g: OpenGroup): void => {
    const entry = closeGroup(g, world, current, ever);
    if (entry !== null) closed.push(entry);
  };

  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (resolve(e, world, current, ever) === null) continue;
    const g = open.get(e.type);
    if (g !== undefined && e.atMs - g.anchorAtMs <= GROUP_WINDOW_MS) {
      g.events.push(e);
      continue;
    }
    if (g !== undefined) emit(g);
    open.set(e.type, { type: e.type, anchorAtMs: e.atMs, events: [e] });
  }

  const stillOpen: OpenGroup[] = [];
  for (const g of open.values()) {
    if (ctx.nowMs - g.anchorAtMs >= GROUP_WINDOW_MS) emit(g);
    else stillOpen.push(g);
  }
  if (closed.length === 0 && stillOpen.length === world.chronicleOpen.length && events.length === 0) return world;

  const firstSeq = (g: OpenGroup): number => g.events[0]?.seq ?? 0;
  return {
    ...world,
    chronicle: [...world.chronicle, ...closed].sort((a, b) => a.seq - b.seq),
    chronicleOpen: stillOpen.sort((a, b) => firstSeq(a) - firstSeq(b)),
  };
}
