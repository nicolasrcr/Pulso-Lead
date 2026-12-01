import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { bizContentFromForm, JT_PUSH_ACK, JtPushError, parseStatusPush, parseTrajectoryPush, verifyPush } from "../src/jt/webhook";
import { normalizeJtEvent } from "../src/jt/events";
import { decimalToCents, centsToDecimal } from "../src/jt/payload";

const acc = { apiAccount: "A1", privateKey: "KEY" };
const sign = (biz: string) => createHash("md5").update(biz + acc.privateKey).digest("base64");

describe("push da J&T (webhooks recebidos)", () => {
  const biz = JSON.stringify({ billCode: "JT1", txlogisticId: "PL-1", details: [
    { scanTime: "2026-11-02 10:00:00", scanType: "saída", scanCode: 94 },
    { scanTime: "2026-11-01 09:00:00", scanType: "coleta", scanCode: 10 },
    { scanTime: "2026-11-03 09:00:00", scanType: "problema", scanCode: 110, problemType: "D65b" },
  ] });
  it("aceita só assinatura sobre o bizContent exato e o apiAccount da conta", () => {
    expect(verifyPush({ apiAccount: "A1", digest: sign(biz), bizContent: biz }, acc)).toMatchObject({ billCode: "JT1" });
    expect(() => verifyPush({ apiAccount: "A1", digest: sign(biz), bizContent: biz + " " }, acc)).toThrow(JtPushError);
    expect(() => verifyPush({ apiAccount: "OUTRA", digest: sign(biz), bizContent: biz }, acc)).toThrow(JtPushError);
    expect(() => verifyPush({ apiAccount: "A1", digest: undefined, bizContent: biz }, acc)).toThrow(JtPushError);
    expect(() => verifyPush({ apiAccount: "A1", digest: sign("{}"), bizContent: "{}" }, { ...acc, privateKey: "X" })).toThrow(JtPushError);
  });
  it("extrai o bizContent do corpo form-urlencoded sem reserializar", () => {
    const body = new URLSearchParams({ bizContent: biz }).toString();
    expect(bizContentFromForm(body)).toBe(biz);
    expect(() => bizContentFromForm("x=1")).toThrow(JtPushError);
    expect(() => bizContentFromForm(undefined)).toThrow(JtPushError);
  });
  it("trajetória: eventos canônicos em ordem cronológica, rawCode preservado", () => {
    const t = parseTrajectoryPush(JSON.parse(biz));
    expect(t.billCode).toBe("JT1");
    expect(t.txlogisticId).toBe("PL-1");
    expect(t.events.map((e) => e.status)).toEqual(["coletado", "em_transito", "nao_entregue"]);
    expect(t.events[2]!.rawCode).toBe("110|D65b");
    expect(() => parseTrajectoryPush({ details: [] })).toThrow(JtPushError);
  });
  it("status: reconhece coleta e cancelamento; o resto fica sem status (não avança o envio)", () => {
    const base = { txlogisticId: "PL-1", billCode: "JT1", jtOrderId: "9", time: "2026-11-01 10:00:00" };
    expect(parseStatusPush({ ...base, scanType: "Coletado" }).status).toBe("coletado");
    expect(parseStatusPush({ ...base, scanType: "Pedido cancelado", reason: "x" })).toMatchObject({ status: "cancelado", reason: "x" });
    expect(parseStatusPush({ ...base, scanType: "已调派业务员" }).status).toBeUndefined();
    expect(parseStatusPush({ ...base, scanType: "Vendedor despachado" }).status).toBeUndefined();
    expect(parseStatusPush({ ...base, scanType: "Coletado" }).occurredAt.toISOString()).toBe("2026-11-01T13:00:00.000Z");
    expect(() => parseStatusPush({ scanType: "x" })).toThrow(JtPushError);
  });
  it("ack é exatamente o que a J&T espera", () => { expect(JT_PUSH_ACK).toEqual({ code: "1", msg: "success", data: "SUCCESS" }); });
});

describe("códigos de baixa oficiais", () => {
  const n = (code: string) => normalizeJtEvent({ code, occurredAt: new Date(0), trackingCode: "J" }).status;
  it("scanCode → status canônico", () => {
    expect(["10", "50", "90", "92", "94", "100", "110", "172", "210"].map(n)).toEqual(
      ["coletado", "em_transito", "em_transito", "em_transito", "em_transito", "entregue", "entrega_falhou", "retornando", "em_transito"]);
  });
  it("problemType refina; entrega (100) sempre vence", () => {
    expect(n("110|D13b")).toBe("endereco_incompleto");
    expect(n("110|D16a")).toBe("nao_entregue");
    expect(n("172|R17a")).toBe("retornando");
    expect(n("110|S41a")).toBe("perdido");
    expect(n("110|Z27a")).toBe("avariado");
    expect(n("110|Z99z")).toBe("entrega_falhou");
    expect(n("100|D65b")).toBe("entregue");
  });
  it("código desconhecido não vira status", () => { expect(n("999")).toBe("desconhecido"); });
});

describe("dinheiro da J&T", () => {
  it("texto decimal → centavos inteiros, sem float", () => {
    expect([decimalToCents("18.90"), decimalToCents("18,9"), decimalToCents("0"), decimalToCents("7"), decimalToCents("1234.05")]).toEqual([1890, 1890, 0, 700, 123405]);
    expect(() => decimalToCents("abc")).toThrow();
    expect(() => decimalToCents("1.234")).toThrow();
    expect(centsToDecimal(15000)).toBe("150.00");
    expect(centsToDecimal(5)).toBe("0.05");
  });
});
