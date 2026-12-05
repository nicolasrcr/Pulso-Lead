import { darkColors, tokens } from "@pulso/ui";
import { describe, it, expect } from "vitest";
import worker, { accentColors, renderPage, safeColor, statusLabel } from "../src/worker.js";

const data = { trackingCode: "JT123", status: "em_transito", delivered: false, carrier: "Enviado via J&T Express",
  history: [{ status: "coletado", at: "2026-11-01T13:00:00Z" }, { status: "em_transito", at: "2026-11-02T10:00:00Z" }] };

describe("página pública de rastreio", () => {
  it("mostra selo da transportadora, status legível e histórico em ordem", () => {
    const h = renderPage(data, { brand: "Loja Exemplo", color: "#1a73e8" });
    expect(h).toContain("Enviado via J&amp;T Express");
    expect(h).toContain('<img src="data:image/svg+xml');
    expect(h).toContain("Em trânsito");
    const lista = h.slice(h.indexOf("<ol>"));
    expect(lista.indexOf("Em trânsito")).toBeLessThan(lista.indexOf("Coletado"));
    expect(h).toContain("Loja Exemplo");
  });
  it("escapa HTML (marca e código não injetam script)", () => {
    const h = renderPage({ ...data, trackingCode: "<script>x</script>" }, { brand: '"><img src=x onerror=alert(1)>', color: "red;}</style><script>" });
    expect(h).not.toContain("<script>x");
    expect(h).not.toContain("<img src=x");
    expect(h).not.toMatch(/<script>/);
  });
  it("cor só aceita hex válido", () => {
    expect(safeColor("#abc")).toBe("#abc");
    expect(safeColor("#1A73E8")).toBe("#1A73E8");
    expect(safeColor("red")).toBe(tokens.color.brand);
    expect(safeColor("#12")).toBe(tokens.color.brand);
  });
  it("status desconhecido vira texto humanizado, nunca código cru", () => {
    expect(statusLabel("entregue")).toBe("Entregue");
    expect(statusLabel("algo_novo")).toBe("Algo novo");
  });
  it("worker: 404 para código inválido sem chamar a API; repassa 404 da API como página amigável", async () => {
    let calls = 0;
    const env = { API_BASE: "https://api.exemplo.com", fetch: async () => { calls++; return new Response("{}", { status: 404 }); } };
    expect((await worker.fetch(new Request("https://t.exemplo.com/a%20b"), env)).status).toBe(404);
    expect(calls).toBe(0);
    const r = await worker.fetch(new Request("https://t.exemplo.com/JT999"), env);
    expect(r.status).toBe(404);
    expect(await r.text()).toContain("não encontrado");
    expect(calls).toBe(1);
  });
  it("worker: sucesso devolve HTML com cache curto e sem indexação", async () => {
    const env = { API_BASE: "https://api.exemplo.com", BRAND_NAME: "Minha Loja", fetch: async () => new Response(JSON.stringify(data), { status: 200 }) };
    const r = await worker.fetch(new Request("https://t.exemplo.com/JT123"), env);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(r.headers.get("x-robots-tag")).toContain("noindex");
    expect(r.headers.get("cache-control")).toContain("max-age=60");
    expect(await r.text()).toContain("Minha Loja");
  });
});

describe("cor da marca com contraste mínimo (3:1 para elementos de interface)", () => {
  it("cor média passa nos dois temas e é mantida", () => {
    expect(accentColors("#1A73E8")).toEqual({ light: "#1A73E8", dark: "#1A73E8" });
  });
  it("cor clara demais para o fundo branco cai para o token no tema claro, mas serve no escuro", () => {
    const a = accentColors("#FFEB3B");
    expect(a.light).toBe(tokens.color.brand);
    expect(a.dark).toBe("#FFEB3B");
  });
  it("cor escura demais para o fundo escuro cai para o token no tema escuro, mas serve no claro", () => {
    const a = accentColors("#0B1F3A");
    expect(a.light).toBe("#0B1F3A");
    expect(a.dark).toBe(darkColors.link);
  });
  it("valor inválido usa os tokens nos dois temas", () => {
    expect(accentColors("vermelho")).toEqual({ light: tokens.color.brand, dark: darkColors.link });
  });
  it("a página usa a variável --accent, não a cor crua", () => {
    const html = renderPage({ status: "enviado", trackingCode: "X1", history: [{ status: "enviado", at: "2026-12-01T12:00:00Z" }] }, { color: "#FFEB3B" });
    expect(html).toContain("--accent:" + tokens.color.brand);
    expect(html).toContain("var(--accent)");
  });
});
