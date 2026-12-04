import { describe, expect, it } from "vitest";
import { orderJoinsFor } from "../src/order-query.ts";

const joins = (where: string) => orderJoinsFor(where).replace(/\s+/g, " ");

describe("joins só do que o filtro usa (contagem do Kanban)", () => {
  it("sem referência a tabelas auxiliares, só pedido e status", () => {
    const j = joins("o.project_id = $1 and s.platform_status = $2");
    expect(j).toContain("from orders o join order_status s on s.order_id=o.id");
    expect(j).not.toMatch(/customers|product_plans|products|carrier_accounts/);
  });
  it("busca por cliente traz customers", () => {
    const j = joins("o.project_id = $1 and strpos(lower(c.name), $2) > 0");
    expect(j).toContain("left join customers c on c.id=o.customer_id");
    expect(j).not.toMatch(/product_plans|carrier_accounts/);
  });
  it("filtro por produto traz o plano junto (o produto depende dele)", () => {
    const j = joins("pr.id = $2");
    expect(j).toContain("left join product_plans pl on pl.id=o.plan_id");
    expect(j).toContain("left join products pr on pr.id=pl.product_id");
  });
  it("filtro por transportadora traz carrier_accounts", () => {
    expect(joins("ca.id = $2")).toContain("left join carrier_accounts ca on ca.id=o.carrier_account_id");
  });
  it("não confunde coluna de o. com alias (o.price, s.pc.x não casam)", () => {
    expect(joins("o.cpc = 1 and s.pr_x = 2")).not.toMatch(/customers|products/);
  });
  it("com tudo referenciado equivale ao orderJoins completo", async () => {
    const { orderJoins } = await import("../src/order-query.ts");
    expect(joins("c.name pl.x pr.name ca.id")).toBe(orderJoins.replace(/\s+/g, " "));
  });
});
