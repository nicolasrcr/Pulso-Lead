import { describe, it, expect } from "vitest";
import { formatBrl, formatBps, formatDays, formatMinutes, sourceLabel, leadStatusLabel } from "../src/format";

describe("formatação", () => {
  it("centavos inteiros em reais (sem float)", () => {
    expect(formatBrl(0)).toMatch(/^R\$\s0,00$/);
    expect(formatBrl(19900)).toMatch(/^R\$\s199,00$/);
    expect(formatBrl(123456789)).toMatch(/^R\$\s1\.234\.567,89$/);
    expect(formatBrl(-1990)).toMatch(/^-R\$\s19,90$/);
  });
  it("pontos-base em porcentagem", () => {
    expect(formatBps(2500)).toBe("25%");
    expect(formatBps(3333)).toBe("33,33%");
    expect(formatBps(0)).toBe("0%");
  });
});

describe("formatação dos KPIs de CRM", () => {
  it("ciclo de vendas em décimos de dia", () => {
    expect(formatDays(0)).toBe("0 dia");
    expect(formatDays(10)).toBe("1 dia");
    expect(formatDays(25)).toBe("2,5 dias");
    expect(formatDays(60)).toBe("6 dias");
  });
  it("tempo de resposta em minutos, horas e dias", () => {
    expect(formatMinutes(0)).toBe("0 min");
    expect(formatMinutes(45)).toBe("45 min");
    expect(formatMinutes(90)).toBe("1h30");
    expect(formatMinutes(120)).toBe("2h");
    expect(formatMinutes(60 * 49)).toBe("2d 1h");
  });
  it("rótulos de origem e de status do lead", () => {
    expect(sourceLabel("payt")).toBe("PayT");
    expect(sourceLabel("import")).toBe("Importação");
    expect(sourceLabel("manual")).toBe("Manual");
    expect(sourceLabel("whatsapp")).toBe("Whatsapp");
    expect(sourceLabel("meu-canal_2")).toBe("Meu canal 2");
    expect(leadStatusLabel("convertido")).toBe("Convertido");
    expect(leadStatusLabel("qualquer")).toBe("Qualquer");
  });
});
