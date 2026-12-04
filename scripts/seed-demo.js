// Dados fictícios de demonstração, criados pela API (mesmas regras, RLS e validações do app).
// Cria (ou reaproveita) o projeto "DEMONSTRAÇÃO · dados fictícios" na organização do usuário, com estoque,
// produtos/planos, afiliados, leads e pedidos. Grava em demo-orders.json os pedidos e o cenário de cada um;
// a etapa 2 (scripts/seed-demo-status.js) gera o SQL que avança envio/pagamento com datas no passado.
//
// Uso: PULSO_API=https://<ref>.supabase.co/functions/v1/api PULSO_EMAIL=... PULSO_PASSWORD=... node scripts/seed-demo.js
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const API = process.env.PULSO_API, EMAIL = process.env.PULSO_EMAIL, PASSWORD = process.env.PULSO_PASSWORD;
if (!API || !EMAIL || !PASSWORD) { console.error("defina PULSO_API, PULSO_EMAIL e PULSO_PASSWORD"); process.exit(1); }
const DEMO_NAME = "DEMONSTRAÇÃO · dados fictícios";

let token = "", project = "";
async function call(method, path, body, extra = {}) {
  const headers = { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(project ? { "x-project-id": project } : {}), ...extra };
  const r = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  const json = text ? JSON.parse(text) : null;
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text}`);
  return json;
}
const pick = (a, i) => a[i % a.length];

const FIRST = ["Ana", "Bruno", "Carla", "Diego", "Eduarda", "Felipe", "Gabriela", "Henrique", "Isabela", "João", "Larissa", "Marcos", "Natália", "Otávio", "Paula", "Rafael", "Sabrina", "Tiago", "Vanessa", "Wagner"];
const LAST = ["Almeida", "Barbosa", "Cardoso", "Dias", "Esteves", "Ferraz", "Gomes", "Henriques", "Igarashi", "Jardim", "Lopes", "Moreira", "Nogueira", "Oliveira", "Pacheco", "Queiroz", "Rezende", "Souza", "Teixeira", "Vasconcelos"];
// CEPs reais de logradouros públicos; nomes, números e telefones são fictícios.
const ADDR = [
  { zip: "01001000", uf: "SP", city: "São Paulo", district: "Sé", street: "Praça da Sé" },
  { zip: "20040020", uf: "RJ", city: "Rio de Janeiro", district: "Centro", street: "Avenida Rio Branco" },
  { zip: "30130010", uf: "MG", city: "Belo Horizonte", district: "Centro", street: "Avenida Afonso Pena" },
  { zip: "70040010", uf: "DF", city: "Brasília", district: "Asa Norte", street: "SBN Quadra 1" },
  { zip: "79002000", uf: "MS", city: "Campo Grande", district: "Centro", street: "Rua 14 de Julho" },
  { zip: "80010000", uf: "PR", city: "Curitiba", district: "Centro", street: "Praça Tiradentes" },
  { zip: "40020000", uf: "BA", city: "Salvador", district: "Centro", street: "Avenida Sete de Setembro" },
  { zip: "60060000", uf: "CE", city: "Fortaleza", district: "Centro", street: "Rua Senador Pompeu" },
  { zip: "90010000", uf: "RS", city: "Porto Alegre", district: "Centro Histórico", street: "Rua dos Andradas" },
  { zip: "74003010", uf: "GO", city: "Goiânia", district: "Setor Central", street: "Avenida Goiás" },
];
// Cenário de cada pedido (a etapa 2 aplica envio/pagamento conforme o cenário).
const SCENARIOS = [
  ...Array(4).fill("reportado"), ...Array(3).fill("cancelado"), ...Array(4).fill("agendado"), ...Array(5).fill("enviado"),
  ...Array(3).fill("saiu_entrega"), "retirada", "endereco_incompleto", "nao_entregue", ...Array(10).fill("pago"),
  ...Array(3).fill("aguardando_pagamento"), ...Array(3).fill("inadimplente"), ...Array(2).fill("frustrado"), "devolvido",
];

async function main() {
  token = (await call("POST", "/v1/auth/login", { email: EMAIL, password: PASSWORD })).token;
  const me = await call("GET", "/v1/me");
  const existing = me.projects.find((p) => p.name === DEMO_NAME);
  const orgId = existing?.organizationId ?? me.projects[0]?.organizationId;
  if (!orgId) throw new Error("usuário sem organização");
  project = existing?.id ?? (await call("POST", "/v1/projects", { organizationId: orgId, name: DEMO_NAME })).id;
  await call("PUT", `/v1/projects/${project}/identity`, { name: "DEMO · fictício", color: "#E76F51" });
  console.log("projeto", project, existing ? "(reaproveitado)" : "(novo)");
  if ((await call("GET", "/v1/orders?limit=1")).orders?.length) { console.log("projeto já tem pedidos; nada a fazer"); return; }

  // Estoque
  const stock = {};
  for (const [sku, name, quantity, minQuantity] of [["CAP-60", "Cápsulas Vitalis 60un", 400, 50], ["CAP-120", "Cápsulas Vitalis 120un", 150, 30], ["SER-30", "Sérum Facial Lumina 30ml", 80, 40], ["CX-PRE", "Caixa presente", 25, 30]]) {
    stock[sku] = (await call("POST", "/v1/stock-items", { sku, name, quantity, minQuantity })).id;
  }
  // Produtos e planos (preço em centavos; comissão em bps ou centavos fixos)
  const plans = [];
  const product = async (name, sku, description, list) => {
    const p = await call("POST", "/v1/products", { name, sku, description });
    for (const [plan, priceCents, commissionRule, bom] of list) plans.push({ ...(await call("POST", `/v1/products/${p.id}/plans`, { name: plan, priceCents, commissionRule, bom })), priceCents, name: plan });
  };
  await product("Vitalis Imunidade", "VITALIS", "Suplemento fictício para demonstração.", [
    ["1 pote", 19790, { type: "percent", bps: 3000 }, [{ stockItemId: stock["CAP-60"], qty: 1 }]],
    ["Kit 3 potes", 39790, { type: "percent", bps: 3500 }, [{ stockItemId: stock["CAP-60"], qty: 3 }]],
    ["Kit 5 potes + brinde", 59790, { type: "fixed", cents: 18000 }, [{ stockItemId: stock["CAP-120"], qty: 2 }, { stockItemId: stock["CX-PRE"], qty: 1 }]],
  ]);
  await product("Lumina Sérum", "LUMINA", "Cosmético fictício para demonstração.", [
    ["1 frasco", 14990, { type: "percent", bps: 2500 }, [{ stockItemId: stock["SER-30"], qty: 1 }]],
    ["Kit 2 frascos", 24990, { type: "fixed", cents: 7000 }, [{ stockItemId: stock["SER-30"], qty: 2 }]],
  ]);
  // Afiliados
  const affiliates = [];
  for (const name of ["Afiliada Bianca (fictícia)", "Afiliado Caio (fictício)", "Afiliada Duda (fictícia)", "Afiliado Enzo (fictício)"]) affiliates.push((await call("POST", "/v1/affiliates", { name })).id);
  // Leads
  const LEAD = [["novo", "instagram"], ["novo", "whatsapp"], ["contatado", "instagram"], ["contatado", "indicacao"], ["qualificado", "whatsapp"], ["qualificado", "site"], ["convertido", "instagram"], ["convertido", "afiliado"], ["perdido", "site"], ["novo", "afiliado"], ["contatado", "whatsapp"], ["qualificado", "instagram"], ["perdido", "whatsapp"], ["convertido", "site"], ["novo", "site"]];
  for (const [i, [status, source]] of LEAD.entries()) {
    const l = await call("POST", "/v1/leads", { name: `${pick(FIRST, i + 7)} ${pick(LAST, i * 3 + 1)}`, phone: `(11) 9${String(81000000 + i * 1371).slice(0, 8)}`, source, ...(source === "afiliado" ? { affiliateId: pick(affiliates, i) } : {}) });
    if (status !== "novo") await call("PATCH", `/v1/leads/${l.id}`, { status });
  }
  // Pedidos: todos começam em pré-análise (Reportado); autorização/cancelamento pela API, o resto na etapa 2.
  const orders = [];
  for (const [i, scenario] of SCENARIOS.entries()) {
    const a = pick(ADDR, i), plan = pick(plans, i * 7 + 3);
    const name = `${pick(FIRST, i)} ${pick(LAST, i * 7 + 2)}`;
    const o = await call("POST", "/v1/orders", {
      planId: plan.id, afterPay: true, externalId: `DEMO-${String(1001 + i)}`,
      ...(i % 3 === 0 ? {} : { affiliateId: pick(affiliates, i) }),
      customer: { name, phone: `(${["11", "21", "31", "61", "67"][i % 5]}) 9${String(70000000 + i * 4321).slice(0, 8)}`, email: `cliente${i + 1}@exemplo.com.br`,
        address: { ...a, number: String(10 + ((i * 37) % 990)), complement: i % 4 === 0 ? "Apto 12" : "" } },
    }, { "idempotency-key": randomUUID() });
    const id = o.id;
    if (scenario === "cancelado") {
      await call("POST", `/v1/orders/${id}/transition`, { axis: "platform", from: "em_analise", to: "cancelado_sem_custo" });
    } else if (scenario !== "reportado") {
      await call("POST", `/v1/orders/${id}/transition`, { axis: "platform", from: "em_analise", to: "criado" });
      await call("POST", `/v1/orders/${id}/release`);
    }
    orders.push({ id, scenario, i });
    process.stdout.write(".");
  }
  console.log("\npedidos", orders.length);
  writeFileSync("demo-orders.json", JSON.stringify({ project, orders }, null, 1));
}
main().catch((e) => { console.error(e.message); process.exit(1); });
