// Worker público de rastreio (white-label). Sem estado e sem PII: só consulta GET /v1/track/:code da API.
// A API é a Edge Function `api` do Supabase (variável API_BASE). BRAND_NAME e BRAND_COLOR (hex) são opcionais.
// Não usa credenciais de nenhum tipo.
import { contrastRatio, darkColors, jtLogoDataUri, tokens } from "@pulso/ui";

const LABELS = {
  aguardando_coleta: "Aguardando coleta", coletado: "Coletado", enviado: "Enviado", em_transito: "Em trânsito",
  rota_entrega: "Saiu para entrega", entregue: "Entregue", entregue_caixa: "Entregue", nao_entregue: "Entrega não realizada",
  entrega_falhou: "Tentativa de entrega falhou", pronto_retirada: "Pronto para retirada", retornando: "Retornando ao remetente",
  devolvido: "Devolvido", preparando_logistica: "Preparando envio", preparando: "Preparando envio", atrasado: "Atrasado",
  avariado: "Avaria registrada", extraviado: "Extraviado", perdido: "Extraviado", cancelado: "Cancelado", etiqueta_cancelada: "Etiqueta cancelada",
};
export const statusLabel = (s) => LABELS[s] ?? (String(s ?? "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) || "Atualizado");
export const safeColor = (c) => (typeof c === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c) ? c : tokens.color.brand);
/** A cor da marca vira borda (elemento de interface): exige 3:1 contra o fundo de cada tema; senão usa o token do tema. */
export function accentColors(c) {
  const ok = typeof c === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c);
  const full = ok && c.length === 4 ? `#${[...c.slice(1)].map((x) => x + x).join("")}` : c;
  const pick = (surface, token) => (ok && contrastRatio(full, surface) >= 3 ? c : token);
  return { light: pick(tokens.color.surface, tokens.color.brand), dark: pick(darkColors.surface, darkColors.link) };
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const fmt = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }); };

const vars = (c) => Object.entries(c).map(([k, v]) => `--${k}:${v}`).join(";");

const shell = (brand, color, inner) => { const a = accentColors(color); return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="light dark"><title>Rastreio | ${esc(brand)}</title>
<style>:root{${vars(tokens.color)};--accent:${a.light}}@media (prefers-color-scheme:dark){:root{${vars(darkColors)};--accent:${a.dark}}}
body{font:16px/1.5 system-ui,sans-serif;margin:0;background:var(--background);color:var(--text)}main{max-width:560px;margin:0 auto;padding:24px 16px}
header{border-top:6px solid var(--accent);background:var(--surface);padding:16px;border-radius:10px;font-weight:600}
.now{margin:24px 0}h1{font-size:28px;line-height:1.2;margin:0 0 8px}h2{font-size:14px;color:var(--muted);margin:0 0 8px}p{margin:8px 0}
.carrier{display:flex;align-items:center;gap:10px;font-weight:600}
ol{list-style:none;padding:0;margin:0}li{background:var(--surface);border-left:4px solid var(--border);padding:10px 14px;margin-bottom:8px;border-radius:6px}
li.cur{border-left-color:var(--accent);font-weight:600}small{color:var(--muted);font-weight:400}</style></head><body><main><header>${esc(brand)}</header>${inner}</main></body></html>`; };

const message = (text) => `<div class="now"><h1>${text}</h1></div>`;

export function renderPage(d, { brand = "Rastreio", color } = {}) {
  const c = safeColor(color);
  const hist = [...(d.history ?? [])].sort((a, b) => new Date(b.at) - new Date(a.at));
  const items = hist.map((h, i) => `<li${i === 0 ? ' class="cur"' : ""}>${esc(statusLabel(h.status))}<br><small>${esc(fmt(h.at))}</small></li>`).join("");
  const badge = d.carrier ? `<p class="carrier"><img src="${jtLogoDataUri}" alt="" width="40" height="40"><span>${esc(d.carrier)}</span></p>` : "";
  return shell(brand, c, `<section class="now"><h1>${esc(statusLabel(d.status))}</h1><p>Código <strong>${esc(d.trackingCode)}</strong></p>${badge}</section>
<h2>Histórico</h2><ol>${items || "<li><small>Ainda sem movimentações.</small></li>"}</ol>`);
}

const html = (body, status = 200, extra = {}) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex, nofollow", ...extra } });

export default {
  async fetch(req, env) {
    const code = decodeURIComponent(new URL(req.url).pathname.replace(/^\/+/, "").split("/")[0] ?? "");
    const brand = env.BRAND_NAME ?? "Rastreio", color = env.BRAND_COLOR;
    const notFound = () => html(shell(brand, safeColor(color), message("Código de rastreio não encontrado.")), 404, { "cache-control": "no-store" });
    if (!/^[A-Za-z0-9-]{4,60}$/.test(code)) return notFound();
    const doFetch = env.fetch ?? fetch;
    const base = env.API_BASE;
    if (!base) return html(shell(brand, safeColor(color), message("Serviço indisponível. Tente novamente em instantes.")), 503, { "cache-control": "no-store" });
    const ip = req.headers.get("cf-connecting-ip"); // mantém o limite de taxa por visitante
    let r;
    try { r = await doFetch(`${base}/v1/track/${encodeURIComponent(code)}`, { redirect: "manual", ...(ip ? { headers: { "cf-connecting-ip": ip } } : {}) }); }
    catch { return html(shell(brand, safeColor(color), message("Serviço indisponível. Tente novamente em instantes.")), 503, { "cache-control": "no-store" }); }
    if (r.status === 404) return notFound();
    if (!r.ok) return html(shell(brand, safeColor(color), message("Serviço indisponível. Tente novamente em instantes.")), 502, { "cache-control": "no-store" });
    return html(renderPage(await r.json(), { brand, color }), 200, { "cache-control": "public, max-age=60" });
  },
};
