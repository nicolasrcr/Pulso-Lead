import { describe, expect, it } from "vitest";
import { nextSort, pageSlice, sortRows } from "../src/table-model";

type R = { n: string; v: number | null };
const rows: R[] = [{ n: "b", v: 2 }, { n: "a", v: null }, { n: "c", v: 1 }];
const byV = (a: R, b: R) => (a.v ?? 0) - (b.v ?? 0);

describe("ordenação", () => {
  it("sem ordenação mantém a ordem original", () => expect(sortRows(rows, null, "asc").map((r) => r.n)).toEqual(["b", "a", "c"]));
  it("ascendente e descendente, sem alterar o array original", () => {
    expect(sortRows(rows, byV, "asc").map((r) => r.n)).toEqual(["a", "c", "b"]);
    expect(sortRows(rows, byV, "desc").map((r) => r.n)).toEqual(["b", "c", "a"]);
    expect(rows.map((r) => r.n)).toEqual(["b", "a", "c"]);
  });
  it("é estável quando os valores empatam", () => {
    const eq = [{ n: "x", v: 1 }, { n: "y", v: 1 }, { n: "z", v: 1 }];
    expect(sortRows(eq, byV, "desc").map((r) => r.n)).toEqual(["x", "y", "z"]);
  });
  it("clique alterna: sem ordem, asc, desc, sem ordem; outra coluna recomeça em asc", () => {
    expect(nextSort({ col: null, dir: "asc" }, "Nome")).toEqual({ col: "Nome", dir: "asc" });
    expect(nextSort({ col: "Nome", dir: "asc" }, "Nome")).toEqual({ col: "Nome", dir: "desc" });
    expect(nextSort({ col: "Nome", dir: "desc" }, "Nome")).toEqual({ col: null, dir: "asc" });
    expect(nextSort({ col: "Nome", dir: "desc" }, "Valor")).toEqual({ col: "Valor", dir: "asc" });
  });
});

describe("paginação", () => {
  const list = Array.from({ length: 23 }, (_, i) => i);
  it("sem pageSize devolve tudo numa página", () => expect(pageSlice(list, 0, undefined)).toMatchObject({ items: list, pages: 1, page: 0 }));
  it("fatia a página pedida e conta o total", () => {
    const p = pageSlice(list, 2, 10);
    expect(p.items).toEqual([20, 21, 22]);
    expect(p).toMatchObject({ pages: 3, from: 21, to: 23, total: 23 });
  });
  it("página fora do intervalo é ajustada (lista encolheu)", () => expect(pageSlice(list, 9, 10).page).toBe(2));
  it("lista vazia tem uma página vazia", () => expect(pageSlice([], 0, 10)).toMatchObject({ items: [], pages: 1, from: 0, to: 0 }));
});
