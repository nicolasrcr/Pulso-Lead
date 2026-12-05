import { describe, expect, it } from "vitest";
import { initials, orderEta } from "../src/eta";

const o = { dispatchDate: "2026-12-06", etaDate: "2026-12-13", deliveryDays: 7, deliveredAt: null };
describe("previsão de chegada", () => {
  it("antes do envio agendado mostra quando sai e a chegada", () => {
    expect(orderEta(o, "initial", "2026-12-05")).toMatchObject({ tone: "muted", text: "Envio em 1 dia · chega até 13/12" });
  });
  it("em trânsito conta os dias até a chegada e alerta na véspera", () => {
    expect(orderEta(o, "in_progress", "2026-12-08")!.text).toBe("Chega em até 5 dias (13/12)");
    expect(orderEta(o, "in_progress", "2026-12-12")).toMatchObject({ tone: "warn", text: "Chegada prevista amanhã" });
    expect(orderEta(o, "in_progress", "2026-12-13")!.text).toBe("Chegada prevista hoje");
  });
  it("passou do prazo vira atraso; entregue e falhas não contam prazo", () => {
    expect(orderEta(o, "in_progress", "2026-12-15")).toMatchObject({ tone: "bad", text: "Atrasado 2 dias (previsto 13/12)" });
    expect(orderEta({ ...o, deliveredAt: "2026-12-10T15:00:00Z" }, "success", "2026-12-15")!.text).toBe("Entregue em 10/12");
    expect(orderEta(o, "failure", "2026-12-15")!.tone).toBe("bad");
    expect(orderEta({ ...o, etaDate: null }, "initial")).toBeNull();
  });
  it("iniciais do vendedor", () => {
    expect(initials("José da Silva Nunes")).toBe("JN");
    expect(initials("Marcio")).toBe("M");
    expect(initials(null)).toBe("?");
  });
});
