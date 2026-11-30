/**
 * Joins a Vite base (`/`, `./`, `/haunted-chronicle/`, with or without the trailing slash)
 * and an asset path (with or without a leading slash) using exactly one slash between them.
 */
export function assetUrl(path: string, base: string): string {
  const head = (base || "/").replace(/\/+$/, "");
  const tail = path.replace(/^\/+/, "");
  return `${head}/${tail}`;
}
