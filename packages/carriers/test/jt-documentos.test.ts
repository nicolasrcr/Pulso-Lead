import { describe, it, expect } from "vitest";
import { buildAddOrder, buildDceApply, buildSubscribeWeight, jtErrorHint, parseStatusPush, parseWeightPush, JtAdapter, type JtSender } from "../src";
import type { ShipmentInput } from "@pulso/domain";

const sender: JtSender = { name: "REMETENTE", company: "EMPRESA", postCode: "70000-000", taxNumber: "62.333.509/0001-03", phone: "61999999999", prov: "DF", city: "BRASILIA", area: "ASA SUL", street: "RUA X", streetNumber: "100" };
const cred = { customerCode: "C1", password: "p", privateKey: "K", apiAccount: "A" };
const input = (invoice: Partial<NonNullable<ShipmentInput["invoice"]>>, name = "Item"): ShipmentInput => ({
  orderId: "P1", recipientName: "Fulano de Tal com um nome muito comprido mesmo", recipientDocument: "12345678909", recipientPhone: "11988887777",
  destination: { zip: "01001000", uf: "SP", city: "SAO PAULO", street: "SE", number: "1", district: "SE" },
  parcel: { weightGrams: 1234, lengthCm: 10, widthCm: 10, heightCm: 10 }, totalCents: 10_000, items: [{ name, quantity: 1, unitCents: 10_000, ncm: "12345678" }],
  invoice: { number: "10", series: "1", accessKey: "1".repeat(44), issuedAt: "2026-12-01 10:00:00", issuerTaxId: "62333509000103", ...invoice },
});

describe("documentos fiscais J&T", () => {
  it("corta nomes nos limites e envia peso com 2 casas", () => {
    const p = buildAddOrder(cred, sender, input({}, "x".repeat(50)), "PL-1");
    expect(p.receiver.name.length).toBeLessThanOrEqual(32);
    expect(p.items[0]!.itemName).toHaveLength(30);
    expect(p.weight).toBe("1.23");
  });
  it("declaração de conteúdo: docType 1 sem chave", () => {
    const p = buildAddOrder(cred, sender, input({ type: "dc", accessKey: "", series: "", issuerTaxId: "" }), "PL-1");
    expect(p).toMatchObject({ docType: 1, invoiceNumber: "10", invoiceMoney: "100" });
    expect(p).not.toHaveProperty("invoiceAccessKey");
  });
  it("DC-e: docType 20 exige chave", () => {
    expect(buildAddOrder(cred, sender, input({ type: "dce" }), "PL-1")).toMatchObject({ docType: 20, invoiceAccessKey: "1".repeat(44) });
    expect(() => buildAddOrder(cred, sender, input({ type: "dce", accessKey: "1" }), "PL-1")).toThrow(/44/);
  });
  it("CT-e exige a chave do CT-e", () => {
    expect(() => buildAddOrder(cred, sender, input({ type: "cte" }), "PL-1")).toThrow(/CT-e/);
    expect(buildAddOrder(cred, sender, input({ type: "cte", cteKey: "2".repeat(44) }), "PL-1")).toMatchObject({ docType: 0, invoiceType: "CT-e", cteKey: "2".repeat(44) });
  });
  it("emite DC-e e devolve a chave", async () => {
    const a = new JtAdapter({ credentials: cred, sender, env: "homolog", labelBaseUrl: "https://x", transport: async (r) => {
      expect(r.url).toMatch(/\/api\/dce\/apply$/);
      return { status: 200, json: { code: "1", data: { dceId: "3".repeat(44), recordTime: "2026-12-02 10:00:00" } } };
    } });
    const dce = { recipientName: "F", recipientDocument: "12345678909", destination: input({}).destination, items: input({}).items! };
    expect(await a.applyDce(dce)).toEqual({ accessKey: "3".repeat(44), recordedAt: "2026-12-02 10:00:00" });
    expect(buildDceApply(cred, sender, dce).items[0]!.itemValue).toBe("100.00");
  });
  it("peso: assinatura limitada a 30 e push convertido para gramas", () => {
    expect(() => buildSubscribeWeight(Array(31).fill("A"))).toThrow(/30/);
    expect(parseWeightPush({ billCode: "JT1", length: 20, width: 10, height: 5, packageChargeWeight: "1.25" })).toEqual({ billCode: "JT1", weightGrams: 1250, lengthCm: 20, widthCm: 10, heightCm: 5 });
    expect(() => parseWeightPush({ billCode: "JT1" })).toThrow(/peso/);
  });
  it("status: entrada no armazém conta como coletado e lê Weight", () => {
    expect(parseStatusPush({ txlogisticId: "PL-1", scanType: "已入仓", time: "2026-12-01 10:00:00", Weight: "2" })).toMatchObject({ status: "coletado", weightKg: "2" });
  });
  it("orienta recusas frequentes", () => {
    expect(jtErrorHint("0", "Please fill in the correct shipment type")).toMatch(/EZ/);
    expect(jtErrorHint("145003031", "x")).toMatch(/bizContent/);
  });
});
