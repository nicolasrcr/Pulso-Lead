import { describe, it, expect } from "vitest";
import { summarize, type DashRow } from "../src/dashboard";
import { averageRounded, npsScore, npsFromCounts, affiliateRetention, leadKpis, leadKpisFromTotals, isValidScore } from "../src/kpis";

const row = (o: Partial<DashRow> = {}): DashRow => ({ orders: 0, grossCents: 0, paid: 0, paidCents: 0, delivered: 0, lost: 0, returned: 0, overdue: 0, ...o });

describe("kpis: médias em centavos inteiros", () => {
  it("averageRounded arredonda meio para cima e protege divisão por zero", () => {
    expect(averageRounded(10_000, 3)).toBe(3333);
    expect(averageRounded(5, 2)).toBe(3);
    expect(averageRounded(100, 0)).toBe(0);
  });
  it("summarize expõe ticket médio (bruto/pedidos) e ticket pago (pago/pagos)", () => {
    const s = summarize([row({ orders: 4, grossCents: 40_000, paid: 2, paidCents: 30_001 })]);
    expect(s.kpis.ticketCents).toBe(10_000);
    expect(s.kpis.paidTicketCents).toBe(15_001);
  });
  it("ciclo de vendas = dias somados / pedidos entregues, em décimos de dia", () => {
    const s = summarize([row({ cycleDaysSum: 25, cycleOrders: 4 }), row({ cycleDaysSum: 5, cycleOrders: 1 })]);
    expect(s.kpis.cycleDaysX10).toBe(60);
  });
  it("pipeline soma valor e quantidade em aberto", () => {
    const s = summarize([row({ openCents: 1_000, openOrders: 1 }), row({ openCents: 2_500, openOrders: 2 })]);
    expect(s.kpis.pipelineCents).toBe(3_500);
    expect(s.kpis.pipelineOrders).toBe(3);
  });
  it("resumos podem ser somados de novo (consolidado de projetos) sem perder ciclo e pipeline", () => {
    const a = summarize([row({ orders: 2, cycleDaysSum: 10, cycleOrders: 2, openCents: 700, openOrders: 1 })]);
    const b = summarize([row({ orders: 1, cycleDaysSum: 2, cycleOrders: 1, openCents: 300, openOrders: 1 })]);
    const t = summarize([a, b]);
    expect(t.kpis).toMatchObject({ cycleDaysX10: 40, pipelineCents: 1000, pipelineOrders: 2 });
  });
  it("sem dados, tudo zero (sem NaN) e campos opcionais ausentes valem zero", () => {
    expect(summarize([]).kpis).toEqual({ ticketCents: 0, paidTicketCents: 0, cycleDaysX10: 0, pipelineCents: 0, pipelineOrders: 0 });
  });
});

describe("kpis: NPS", () => {
  it("promotores 9-10, neutros 7-8, detratores 0-6; NPS = %prom - %det", () => {
    const r = npsScore([10, 9, 9, 8, 7, 6, 0, 10]);
    expect(r).toEqual({ responses: 8, promoters: 4, passives: 2, detractors: 2, nps: 25 });
  });
  it("sem respostas, NPS zero", () => expect(npsScore([])).toEqual({ responses: 0, promoters: 0, passives: 0, detractors: 0, nps: 0 }));
  it("só detratores = -100; só promotores = 100", () => {
    expect(npsScore([0, 3]).nps).toBe(-100);
    expect(npsScore([10, 10]).nps).toBe(100);
  });
  it("nota válida é inteiro de 0 a 10", () => {
    expect([0, 10, 7].every(isValidScore)).toBe(true);
    expect([-1, 11, 5.5, NaN].some(isValidScore)).toBe(false);
  });
});

describe("kpis: retenção e churn de afiliados", () => {
  it("retidos = ativos nos dois períodos; churn = anteriores que sumiram", () => {
    const r = affiliateRetention(["a", "b", "c", "d"], ["b", "c", "e"]);
    expect(r).toEqual({ previous: 4, retained: 2, churned: 2, newcomers: 1, retentionBps: 5000, churnBps: 5000 });
  });
  it("sem período anterior, retenção e churn são zero", () => {
    expect(affiliateRetention([], ["x"])).toEqual({ previous: 0, retained: 0, churned: 0, newcomers: 1, retentionBps: 0, churnBps: 0 });
  });
  it("ids repetidos não contam duas vezes", () => {
    expect(affiliateRetention(["a", "a"], ["a", "a"]).retained).toBe(1);
  });
});

describe("kpis: leads", () => {
  const T = (m: number) => m * 60_000;
  it("conversão = convertidos / total; resposta média em minutos só de quem teve contato", () => {
    const r = leadKpis([
      { status: "convertido", createdAtMs: 0, firstContactAtMs: T(10) },
      { status: "perdido", createdAtMs: 0, firstContactAtMs: T(30) },
      { status: "novo", createdAtMs: 0, firstContactAtMs: null },
      { status: "qualificado", createdAtMs: 0, firstContactAtMs: T(5) },
    ]);
    expect(r).toEqual({ total: 4, converted: 1, lost: 1, contacted: 3, conversionBps: 2500, lostBps: 2500, avgResponseMinutes: 15 });
  });
  it("vazio = zeros", () => expect(leadKpis([])).toEqual({ total: 0, converted: 0, lost: 0, contacted: 0, conversionBps: 0, lostBps: 0, avgResponseMinutes: 0 }));
  it("contato antes da criação (relógio torto) conta como 0 min, nunca negativo", () => {
    expect(leadKpis([{ status: "novo", createdAtMs: T(10), firstContactAtMs: T(5) }]).avgResponseMinutes).toBe(0);
  });
});

describe("kpis: versões a partir de totais agregados", () => {
  it("npsFromCounts = npsScore sobre as mesmas notas", () => {
    expect(npsFromCounts(4, 2, 2)).toEqual(npsScore([10, 9, 9, 10, 8, 7, 6, 0]));
  });
  it("leadKpisFromTotals calcula taxas e resposta média", () => {
    expect(leadKpisFromTotals({ total: 4, converted: 1, lost: 1, contacted: 3, responseMsSum: 45 * 60_000 }))
      .toEqual({ total: 4, converted: 1, lost: 1, contacted: 3, conversionBps: 2500, lostBps: 2500, avgResponseMinutes: 15 });
  });
});
