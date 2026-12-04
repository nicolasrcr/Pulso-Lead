import { describe, expect, it } from "vitest";
import { makeDbLimiter } from "../src/rate-limit.ts";

const poolOf = (rows: (sql: string, params: unknown[]) => unknown) => ({ query: async (sql: string, params: unknown[]) => ({ rows: [{ ok: rows(sql, params) }] }) }) as never;

describe("limite de taxa persistente", () => {
  it("usa app.rate_take com chave, máximo e janela", async () => {
    let seen: { sql: string; params: unknown[] } | null = null;
    const lim = makeDbLimiter(poolOf((sql, params) => { seen = { sql, params }; return true; }), 20, 60_000);
    expect(await lim.take("a:1.2.3.4")).toBe(true);
    expect(seen!.sql).toContain("app.rate_take");
    expect(seen!.params).toEqual(["a:1.2.3.4", 20, 60]);
  });
  it("repassa a recusa do banco", async () => {
    const lim = makeDbLimiter(poolOf(() => false), 20, 60_000);
    expect(await lim.take("a:x")).toBe(false);
  });
  it("se o banco falhar, cai no limite em memória em vez de abrir ou travar o login", async () => {
    const broken = { query: async () => { throw new Error("db fora"); } } as never;
    const lim = makeDbLimiter(broken, 2, 60_000);
    expect(await lim.take("a:y")).toBe(true);
    expect(await lim.take("a:y")).toBe(true);
    expect(await lim.take("a:y")).toBe(false);
  });
});
