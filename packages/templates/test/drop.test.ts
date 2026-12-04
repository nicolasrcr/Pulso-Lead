import { describe, it, expect } from "vitest";
import { posPagoV1, exceptionBuckets, dropTransition } from "../src/index";

const order = (platform: string, payment: string, shipping = "sem_status") => ({ platform, payment, shipping });

describe("arrastar card no quadro → transição derivada do template", () => {
  it("sem status de pagamento → Aguardando Pagamento", () => {
    expect(dropTransition(posPagoV1.kanban, posPagoV1, order("criado", "sem_status"), "aguardando_pagamento")).toEqual({ axis: "payment", from: "sem_status", to: "pendente" });
  });
  it("coluna inexistente ou a mesma coluna do card", () => {
    expect(dropTransition(posPagoV1.kanban, posPagoV1, order("cobrado", "pendente"), "nao_existe")).toBeNull();
    expect(dropTransition(posPagoV1.kanban, posPagoV1, order("inadimplente", "pendente"), "inadimplencias")).toBeNull();
  });
  it("pagamento pendente → Pagos", () => {
    expect(dropTransition(posPagoV1.kanban, posPagoV1, order("cobrado", "pendente"), "pagos")).toEqual({ axis: "payment", from: "pendente", to: "pago" });
  });
  it("cobrado → Inadimplências e inadimplente → Frustrados", () => {
    expect(dropTransition(posPagoV1.kanban, posPagoV1, order("cobrado", "pendente"), "inadimplencias")).toEqual({ axis: "platform", from: "cobrado", to: "inadimplente" });
    expect(dropTransition(posPagoV1.kanban, posPagoV1, order("inadimplente", "pendente"), "frustrados")).toEqual({ axis: "platform", from: "inadimplente", to: "frustrado" });
  });
  it("colunas de transporte não aceitam (status vem da transportadora)", () => {
    expect(dropTransition(posPagoV1.kanban, posPagoV1, order("cobrado", "pendente", "enviado"), "entregues")).toBeNull();
  });
  it("transição fora do template é recusada", () => {
    expect(dropTransition(posPagoV1.kanban, posPagoV1, order("frustrado", "pendente"), "inadimplencias")).toBeNull();
    expect(dropTransition(posPagoV1.kanban, posPagoV1, order("cobrado", "pago"), "pagos")).toBeNull();
  });
  it("quadro de exceções: cobrado → Frustrados e Reportado → Cancelado sem Custo", () => {
    expect(dropTransition(exceptionBuckets, posPagoV1, order("cobrado", "pendente"), "frustrados")).toEqual({ axis: "platform", from: "cobrado", to: "frustrado" });
    expect(dropTransition(exceptionBuckets, posPagoV1, order("em_analise", "sem_status"), "sem_custo")).toEqual({ axis: "platform", from: "em_analise", to: "cancelado_sem_custo" });
  });
});
