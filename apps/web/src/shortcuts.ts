export type Density = "comfortable" | "compact";
export const normalizeDensity = (v: unknown): Density => (v === "compact" ? "compact" : "comfortable");

type KeyLike = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; target: { tagName?: string; isContentEditable?: boolean } | null };

/** "/" foca a busca, como em GitHub e Gmail, a menos que a pessoa esteja digitando ou use um atalho do navegador. */
export function shouldFocusSearch(e: KeyLike): boolean {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return false;
  const t = e.target;
  if (!t) return true;
  return !(t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName ?? ""));
}
