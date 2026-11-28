import ignore, { type Ignore } from "ignore";

/**
 * Hierarchical .gitignore matching. Each .gitignore applies to paths below the
 * directory that holds it, with patterns relative to that directory.
 * All paths are project-relative with "/" separators.
 */
export class IgnoreRules {
  private readonly layers: { base: string; matcher: Ignore }[] = [];

  /** Registers the content of the .gitignore found in `baseDir` ("" is the project root). */
  add(baseDir: string, content: string): void {
    this.layers.push({ base: baseDir, matcher: ignore().add(content) });
  }

  /** True when any applicable .gitignore ignores the path. Directories are tested with a trailing slash. */
  ignores(relPath: string, isDir: boolean): boolean {
    for (const { base, matcher } of this.layers) {
      let rel: string;
      if (base === "") rel = relPath;
      else if (relPath.startsWith(base + "/")) rel = relPath.slice(base.length + 1);
      else continue;
      if (rel === "") continue;
      if (matcher.ignores(isDir ? rel + "/" : rel)) return true;
    }
    return false;
  }
}
