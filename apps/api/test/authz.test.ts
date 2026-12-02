import { describe, it, expect } from "vitest";
import { granteeIn, granteesIn, HttpError } from "../src/authz";
import type { Queryable } from "../src/tenant";

const ORG = "00000000-0000-0000-0000-0000000000a0", P1 = "00000000-0000-0000-0000-0000000000a1", P2 = "00000000-0000-0000-0000-0000000000a2";
const OTHER_ORG = "00000000-0000-0000-0000-0000000000b0";
const ms = [
  { role: "operator", capabilities: ["orders.create"], project_id: P1, organization_id: ORG, approved_at: "2026-01-01T00:00:00Z" },
  { role: "project_admin", capabilities: ["users.manage"], project_id: P2, organization_id: ORG, approved_at: null },
  { role: "org_admin", capabilities: [], project_id: null, organization_id: OTHER_ORG, approved_at: "2026-01-01T00:00:00Z" },
];

/** Banco falso que responde pela forma do SQL e conta as idas ao banco. */
function fake(opts: { projects?: { id: string; organization_id: string }[]; platformAdmin?: boolean | null; memberships?: unknown[] } = {}) {
  const calls: string[] = [];
  const projects = opts.projects ?? [{ id: P1, organization_id: ORG }, { id: P2, organization_id: ORG }];
  const c: Queryable = {
    async query(sql, params) {
      calls.push(sql);
      const ids = (params?.[0] ?? []) as string | string[];
      const wanted = Array.isArray(ids) ? ids : [ids];
      return { rows: [{ projects: projects.filter((p) => wanted.includes(p.id)), platform_admin: opts.platformAdmin ?? false, memberships: opts.memberships ?? ms }] };
    },
  };
  return { c, calls };
}

describe("granteeIn", () => {
  it("resolve papel e capabilities com UMA consulta", async () => {
    const { c, calls } = fake();
    const g = await granteeIn(c, "u1", P1);
    expect(calls).toHaveLength(1);
    expect(g).toEqual({ role: "operator", capabilities: ["orders.create"], platformAdmin: false });
  });
  it("membro não aprovado não conta; membership de outra org não vale", async () => {
    const { c } = fake();
    expect(await granteeIn(c, "u1", P2)).toEqual({ role: "affiliate", capabilities: [], platformAdmin: false });
  });
  it("projeto inexistente ou invisível = 403", async () => {
    const { c } = fake({ projects: [] });
    await expect(granteeIn(c, "u1", P1)).rejects.toMatchObject({ status: 403, error: "forbidden" });
    await expect(granteeIn(c, "u1", P1)).rejects.toBeInstanceOf(HttpError);
  });
  it("platform_admin vem da consulta; ausente/nulo vira false", async () => {
    expect((await granteeIn(fake({ platformAdmin: true }).c, "u1", P1)).platformAdmin).toBe(true);
    expect((await granteeIn(fake({ platformAdmin: null }).c, "u1", P1)).platformAdmin).toBe(false);
  });
});

describe("granteesIn (lote)", () => {
  it("N projetos com UMA consulta, mesmo resultado que granteeIn por projeto", async () => {
    const { c, calls } = fake();
    const m = await granteesIn(c, "u1", [P1, P2]);
    expect(calls).toHaveLength(1);
    expect(m.get(P1)).toEqual(await granteeIn(fake().c, "u1", P1));
    expect(m.get(P2)).toEqual(await granteeIn(fake().c, "u1", P2));
  });
  it("projeto invisível simplesmente não entra no mapa; lista vazia não consulta", async () => {
    const { c, calls } = fake({ projects: [{ id: P1, organization_id: ORG }] });
    expect([...(await granteesIn(c, "u1", [P1, P2])).keys()]).toEqual([P1]);
    const e = fake();
    expect((await granteesIn(e.c, "u1", [])).size).toBe(0);
    expect(e.calls).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });
});
