import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { JtAdapter, JtApiError, type JtRequest, type JtTransport } from "../src/jt/adapter";
import { runCarrierContract } from "@pulso/domain/src/carrier-contract";

const cred = { customerCode: "C1", password: "p", privateKey: "K", apiAccount: "A" };
const sender = { name: "R", company: "E", postCode: "70000000", taxNumber: "62333509000103", phone: "61999999999", prov: "DF", city: "BRASILIA", area: "ASA SUL", street: "RUA X", streetNumber: "1" };

function fakeTransport(log: JtRequest[] = []): JtTransport {
  let n = 0;
  return async (req) => {
    log.push(req);
    if (req.url.endsWith("/addOrder")) return { status: 200, json: { code: "1", data: { orderList: [{ billCode: `JT${++n}` }] } } };
    if (req.url.endsWith("/cancelOrder")) return { status: 200, json: { code: "1" } };
    if (req.url.endsWith("/getComCostAndTime")) return { status: 200, json: { code: "1", msg: "success", data: { cost: "18.90", aging: 4, riskPremiumFee: "0", riskPremiumWaybillFee: "0" } } };
    if (req.url.endsWith("/printOrder")) return { status: 200, json: { code: "1", data: { billCode: "JT1", base64EncodeContent: Buffer.from("%PDF-1.4 etiqueta").toString("base64") } } };
    if (req.url.endsWith("/getOrders")) return { status: 200, json: { code: "1", data: [{ billCode: "JT1", txlogisticId: "PL-P1", orderStatus: "103" }] } };
    if (req.url.endsWith("/trace/subscribe")) return { status: 200, json: { code: "1", data: { successWaybillCodes: ["JT1", "JT2"] } } };
    return { status: 200, json: { code: "1", data: [{ details: [
      { scanType: "Saída para entrega", scanTime: "2026-11-03 09:00:00" },
      { scanType: "Coleta", scanTime: "2026-11-01 10:00:00" },
    ] }] } };
  };
}
const make = (log?: JtRequest[], env: "homolog" | "production" = "homolog") =>
  new JtAdapter({ credentials: cred, sender, env, transport: fakeTransport(log), labelBaseUrl: "https://app.exemplo.com/labels", now: () => 1_700_000_000_000 });

// O contrato mínimo não traz NF/itens: o J&T exige — então o contrato roda com os extras via wrapper.
const full = {
  recipientDocument: "12345678909", recipientPhone: "11988887777", totalCents: 10_000,
  items: [{ name: "X", quantity: 1, unitCents: 10_000 }],
  invoice: { number: "1", series: "1", accessKey: "0".repeat(44), issuedAt: "2026-11-01 10:00:00", issuerTaxId: "62333509000103" },
};
runCarrierContract("J&T (transporte mockado)", () => {
  const a = make();
  const orig = a.createShipment.bind(a);
  a.createShipment = (i) => orig({ ...full, ...i });
  return a;
});

describe("JtAdapter — protocolo", () => {
  it("assina o corpo enviado: header digest confere com o bizContent exato", async () => {
    const log: JtRequest[] = [];
    await make(log).createShipment({ orderId: "P1", destination: { zip: "01001000", uf: "SP", city: "SP", street: "R", number: "1", district: "D" }, parcel: { weightGrams: 500, lengthCm: 10, widthCm: 10, heightCm: 10 }, recipientName: "F", ...full });
    const r = log[0]!;
    const biz = new URLSearchParams(r.body).get("bizContent")!;
    expect(r.headers.digest).toBe(createHash("md5").update(biz + "K").digest("base64"));
    expect(r.headers.apiAccount).toBe("A");
    expect(r.headers.timestamp).toBe("1700000000000");
    expect(r.headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(r.url).toBe("https://demoopenapi.jtjms-br.com/webopenplatformapi/api/order/addOrder");
  });
  it("produção usa o host de produção", async () => {
    const log: JtRequest[] = [];
    await make(log, "production").quote({ origin: { zip: "70040010", uf: "DF" }, destination: { zip: "01001000", uf: "SP" }, parcel: { weightGrams: 500, lengthCm: 1, widthCm: 1, heightCm: 1 } });
    expect(log[0]!.url.startsWith("https://openapi.jtjms-br.com/")).toBe(true);
  });
  it("cancela com txlogisticId do pedido criado, reason e orderType 2", async () => {
    const log: JtRequest[] = [];
    const a = make(log);
    const s = await a.createShipment({ orderId: "P2", destination: { zip: "01001000", uf: "SP", city: "SP", street: "R", number: "1", district: "D" }, parcel: { weightGrams: 500, lengthCm: 10, widthCm: 10, heightCm: 10 }, recipientName: "F", ...full });
    await a.cancel(s.trackingCode);
    const body = JSON.parse(new URLSearchParams(log[1]!.body).get("bizContent")!);
    expect(body).toMatchObject({ txlogisticId: "PL-P2", orderType: "2" });
    expect(body.reason).toBeTruthy();
  });
  it("cancel de código desconhecido lança erro explícito", async () => {
    await expect(make().cancel("NAOEXISTE")).rejects.toThrow(JtApiError);
  });
  it("cancel resolve txlogisticId via resolveTxId (após restart)", async () => {
    const a = new JtAdapter({ credentials: cred, sender, env: "homolog", transport: fakeTransport(), labelBaseUrl: "https://x.test", resolveTxId: async () => "PL-Z" });
    expect((await a.cancel("JT9")).cancelled).toBe(true);
  });
  it("código != 1 vira JtApiError com o código da J&T", async () => {
    const a = new JtAdapter({ credentials: cred, sender, env: "homolog", labelBaseUrl: "https://x.test", transport: async () => ({ status: 200, json: { code: "145003050", msg: "Illegal parameters" } }) });
    await expect(a.quote({ origin: { zip: "70040010", uf: "DF" }, destination: { zip: "01001000", uf: "SP" }, parcel: { weightGrams: 500, lengthCm: 1, widthCm: 1, heightCm: 1 } })).rejects.toMatchObject({ code: "145003050" });
  });
  it("track ordena cronologicamente e normaliza", async () => {
    const ev = await make().track("JT1");
    expect(ev.map((e) => e.status)).toEqual(["coletado", "rota_entrega"]);
    expect(ev[0]!.occurredAt.toISOString()).toBe("2026-11-01T13:00:00.000Z");
  });
  it("evento desconhecido → desconhecido, preserva rawCode", () => {
    const e = make().normalizeEvent({ code: "XYZ", occurredAt: new Date(), trackingCode: "J" });
    expect(e).toMatchObject({ status: "desconhecido", rawCode: "XYZ" });
  });

  it("track usa scanCode oficial e problemType, e envia command 0 com billCodes string", async () => {
    const log: JtRequest[] = [];
    const a = new JtAdapter({ credentials: cred, sender, env: "homolog", labelBaseUrl: "https://x.test", now: () => 1, transport: async (r) => { log.push(r); return { status: 200, json: { code: "1", data: [{ billCode: "JT1", details: [
      { scanTime: "2026-11-04 15:00:00", scanType: "assinatura de encomenda", scanCode: 100 },
      { scanTime: "2026-11-02 08:00:00", scanType: "saída", scanCode: 94 },
      { scanTime: "2026-11-03 09:00:00", scanType: "problema", scanCode: 110, problemType: "D13a" },
      { scanTime: "2026-11-01 09:00:00", scanType: "coleta", scanCode: 10 },
    ] }] } }; } });
    const ev = await a.track("JT1");
    expect(ev.map((e) => e.status)).toEqual(["coletado", "em_transito", "endereco_incompleto", "entregue"]);
    expect(ev[2]!.rawCode).toBe("110|D13a");
    const body = JSON.parse(new URLSearchParams(log[0]!.body).get("bizContent")!);
    expect(body).toMatchObject({ command: "0", billCodes: "JT1", customerCode: "C1" });
    expect(log[0]!.url).toBe("https://demoopenapi.jtjms-br.com/webopenplatformapi/api/logistics/trace");
  });
  it("cotação: path oficial, CEPs de 8 dígitos, peso em kg string e preço em centavos inteiros", async () => {
    const log: JtRequest[] = [];
    const q = await make(log).quote({ origin: { zip: "70040-010", uf: "DF" }, destination: { zip: "01001-000", uf: "SP" }, parcel: { weightGrams: 1500, lengthCm: 1, widthCm: 1, heightCm: 1 } });
    expect(q).toEqual({ carrierKey: "jt", priceCents: 1890, etaDays: 4 });
    expect(log[0]!.url).toBe("https://demoopenapi.jtjms-br.com/webopenplatformapi/api/spmComCost/getComCostAndTime");
    expect(JSON.parse(new URLSearchParams(log[0]!.body).get("bizContent")!)).toMatchObject({ originZipCode: "70040010", destinationZipCode: "01001000", productTypeCode: "EZ", goodsTypeCode: "bm000006", weight: "1.5" });
  });
  it("cotação rejeita CEP inválido e peso fora de 0,01–30 kg antes de chamar a J&T", async () => {
    const log: JtRequest[] = [];
    const a = make(log);
    const p = { weightGrams: 500, lengthCm: 1, widthCm: 1, heightCm: 1 };
    await expect(a.quote({ origin: { zip: "70040010", uf: "DF" }, destination: { zip: "123", uf: "SP" }, parcel: p })).rejects.toThrow(/CEP/);
    await expect(a.quote({ origin: { zip: "70040010", uf: "DF" }, destination: { zip: "01001000", uf: "SP" }, parcel: { ...p, weightGrams: 31_000 } })).rejects.toThrow(/peso/);
    expect(log).toHaveLength(0);
  });
  it("etiqueta: printOrder com billCode singular e printSize 0; devolve o PDF decodificado", async () => {
    const log: JtRequest[] = [];
    const l = await make(log).getLabel("JT1");
    expect(Buffer.from(l.pdf).toString("latin1").startsWith("%PDF")).toBe(true);
    expect(log[0]!.url).toBe("https://demoopenapi.jtjms-br.com/webopenplatformapi/api/order/printOrder");
    expect(JSON.parse(new URLSearchParams(log[0]!.body).get("bizContent")!)).toMatchObject({ billCode: "JT1", printSize: 0 });
  });
  it("etiqueta: resposta sem PDF válido vira erro explícito", async () => {
    const mk = (data: unknown) => new JtAdapter({ credentials: cred, sender, env: "homolog", labelBaseUrl: "https://x.test", transport: async () => ({ status: 200, json: { code: "1", data } }) });
    await expect(mk({}).getLabel("JT1")).rejects.toMatchObject({ code: "sem_etiqueta" });
    await expect(mk({ base64EncodeContent: Buffer.from("<html>").toString("base64") }).getLabel("JT1")).rejects.toMatchObject({ code: "etiqueta_invalida" });
  });
  it("getOrders: command 1 por txlogisticId, 2 por billCode; 104 = cancelado; 999002000 = null", async () => {
    const log: JtRequest[] = [];
    const a = make(log);
    expect(await a.getOrder("PL-P1")).toMatchObject({ billCode: "JT1", orderStatus: "103", status: "coletado" });
    await a.getOrder("JT1", "billCode");
    const bodies = log.map((r) => JSON.parse(new URLSearchParams(r.body).get("bizContent")!));
    expect(bodies[0]).toMatchObject({ command: 1, serialNumber: ["PL-P1"] });
    expect(bodies[1]).toMatchObject({ command: 2, serialNumber: ["JT1"] });
    const nf = new JtAdapter({ credentials: cred, sender, env: "homolog", labelBaseUrl: "https://x.test", transport: async () => ({ status: 200, json: { code: "999002000", msg: "Data not found" } }) });
    expect(await nf.getOrder("X")).toBeNull();
    const cx = new JtAdapter({ credentials: cred, sender, env: "homolog", labelBaseUrl: "https://x.test", transport: async () => ({ status: 200, json: { code: "1", data: [{ billCode: "B", orderStatus: "104" }] } }) });
    expect((await cx.getOrder("B", "billCode"))!.status).toBe("cancelado");
  });
  it("assinatura de rastreio: id = apiAccount, traceNode documentado, lotes de 1000", async () => {
    const log: JtRequest[] = [];
    const ok = await make(log).subscribeTracking(["JT1", "JT2"]);
    expect(ok).toEqual(["JT1", "JT2"]);
    expect(log[0]!.url).toBe("https://demoopenapi.jtjms-br.com/webopenplatformapi/api/trace/subscribe");
    expect(JSON.parse(new URLSearchParams(log[0]!.body).get("bizContent")!)).toEqual({ id: "A", list: [
      { traceNode: "1&2&3&4&5&10&11&12&13&16", waybillCode: "JT1" }, { traceNode: "1&2&3&4&5&10&11&12&13&16", waybillCode: "JT2" }] });
    const many = Array.from({ length: 2001 }, (_, i) => `W${i}`);
    const log2: JtRequest[] = [];
    await make(log2).subscribeTracking(many);
    expect(log2).toHaveLength(3);
  });
});

describe("JtAdapter.trackMany", () => {
  const batchTransport = (log: JtRequest[]): JtTransport => async (req) => {
    log.push(req);
    const codes = (JSON.parse(new URLSearchParams(req.body).get("bizContent")!).billCodes as string).split(",");
    // JTX não volta na resposta: deve sair com lista vazia, sem derrubar o lote.
    return { status: 200, json: { code: "1", data: codes.filter((c) => c !== "JTX").map((billCode) => ({ billCode, details: [{ scanCode: 100, scanType: "Entrega", scanTime: "2026-11-03 09:00:00" }] })) } };
  };
  it("agrupa em consultas de no máximo 30 códigos e mapeia os eventos por código", async () => {
    const log: JtRequest[] = [];
    const a = new JtAdapter({ credentials: cred, sender, env: "homolog", transport: batchTransport(log), labelBaseUrl: "https://x.test" });
    const codes = Array.from({ length: 65 }, (_, i) => `JT${i}`); codes[3] = "JTX";
    const m = await a.trackMany(codes);
    expect(log).toHaveLength(3);
    expect(JSON.parse(new URLSearchParams(log[0]!.body).get("bizContent")!).billCodes.split(",")).toHaveLength(30);
    expect(m.size).toBe(65);
    expect(m.get("JT0")![0]!.status).toBe("entregue");
    expect(m.get("JTX")).toEqual([]);
  });
});

