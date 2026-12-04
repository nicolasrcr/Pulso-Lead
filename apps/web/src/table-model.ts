export type SortDir = "asc" | "desc";
export type SortState = { col: string | null; dir: SortDir };

/** Ordena uma cópia. A ordenação do Array é estável, então empates mantêm a ordem original. */
export function sortRows<T>(rows: T[], cmp: ((a: T, b: T) => number) | null, dir: SortDir): T[] {
  if (!cmp) return rows;
  return [...rows].sort(dir === "desc" ? (a, b) => cmp(b, a) : cmp);
}

/** Clique no cabeçalho: sem ordem, asc, desc, sem ordem. Outra coluna recomeça em asc. */
export function nextSort(cur: SortState, col: string): SortState {
  if (cur.col !== col) return { col, dir: "asc" };
  return cur.dir === "asc" ? { col, dir: "desc" } : { col: null, dir: "asc" };
}

export function pageSlice<T>(rows: T[], page: number, pageSize: number | undefined) {
  const total = rows.length;
  if (!pageSize) return { items: rows, page: 0, pages: 1, from: total ? 1 : 0, to: total, total };
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const p = Math.min(Math.max(0, page), pages - 1);
  const start = p * pageSize;
  const items = rows.slice(start, start + pageSize);
  return { items, page: p, pages, from: total ? start + 1 : 0, to: start + items.length, total };
}
