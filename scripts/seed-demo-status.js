// Etapa 2 dos dados fictícios: gera o SQL que avança envio, cobrança e pagamento dos pedidos criados por
// scripts/seed-demo.js, com datas no passado, pela mesma função usada pelo rastreio (app.transition_order).
// Também grava notas de satisfação dos pedidos pagos. Rodar o SQL no SQL Editor do Supabase (papel postgres).
//
// Uso: node scripts/seed-demo-status.js demo-orders.json <id do usuário admin> > demo-status.sql
import { readFileSync } from "node:fs";

const [file, actor] = process.argv.slice(2);
if (!file || !/^[0-9a-f-]{36}$/.test(actor ?? "")) { console.error("uso: seed-demo-status.js demo-orders.json <uuid do admin>"); process.exit(1); }
const { project, orders } = JSON.parse(readFileSync(file, "utf8"));

const SHIP = ["preparando", "aguardando_coleta", "coletado", "em_transito"];
// passos por cenário: [eixo, de, para]; o horário é distribuído entre o início e o fim do cenário
const steps = (sc) => {
  const ship = (...extra) => [...SHIP, ...extra].map((to, k, a) => ["shipping", k === 0 ? "sem_status" : a[k - 1], to]);
  const delivered = ship("rota_entrega", "entregue");
  const bill = [["platform", "criado", "cobrado"], ["payment", "sem_status", "pendente"]];
  switch (sc) {
    case "enviado": return ship();
    case "saiu_entrega": return ship("rota_entrega");
    case "retirada": return ship("pronto_retirada");
    case "endereco_incompleto": return ship("endereco_incompleto");
    case "nao_entregue": return ship("rota_entrega", "nao_entregue");
    case "pago": return [...delivered, ...bill, ["payment", "pendente", "pago"], ["platform", "cobrado", "concluido"]];
    case "aguardando_pagamento": return [...delivered, ...bill];
    case "inadimplente": return [...delivered, ...bill, ["platform", "cobrado", "inadimplente"]];
    case "frustrado": return [...delivered, ...bill, ["platform", "cobrado", "inadimplente"], ["platform", "inadimplente", "frustrado"]];
    case "devolvido": return [...ship("rota_entrega", "nao_entregue", "retornando", "devolvido"), ["platform", "criado", "frustrado"], ["platform", "frustrado", "devolucao_concluida"]];
    default: return [];
  }
};
// janela do cenário em dias atrás [início, fim]: entregues antigos viram inadimplência (> 15 dias)
const WINDOW = { enviado: [4, 1], saiu_entrega: [5, 0.2], retirada: [7, 1], endereco_incompleto: [6, 2], nao_entregue: [8, 2],
  pago: [40, 6], aguardando_pagamento: [12, 3], inadimplente: [45, 20], frustrado: [60, 25], devolvido: [35, 10] };
const COMMENTS = ["Chegou rápido, recomendo.", "Produto bom, entrega no prazo.", "Atendimento excelente.", "Demorou um pouco, mas chegou.", null, "Gostei muito, vou comprar de novo.", null, "Embalagem caprichada.", "Ok.", "Entregador muito educado."];

const q = (s) => `'${s}'`;
// Saída compacta (cabe no SQL Editor): uma linha por pedido; o mapa cenário → passos vai uma vez só.
const used = [...new Set(orders.map((o) => o.scenario))].filter((sc) => steps(sc).length);
const map = used.map((sc) => `when ${q(sc)} then ${q(steps(sc).map((x) => x.join(":")).join(","))}`).join(" ");
const rows = [];
let paid = 0;
for (const o of orders) {
  if (!steps(o.scenario).length) continue;
  const [from, to] = WINDOW[o.scenario];
  const jitter = (o.i * 7919) % 100 / 100; // determinístico por pedido
  const start = from - jitter * (from - to) * 0.5;
  let sat = "null", com = "null";
  if (o.scenario === "pago") { sat = String([10, 9, 10, 8, 9, 10, 7, 10, 9, 6][paid % 10]); const c = COMMENTS[paid % COMMENTS.length]; com = c ? q(c) : "null"; paid++; }
  rows.push(`(${q(o.id)},${q(o.scenario)},${(start * 24).toFixed(0)},${(to * 24).toFixed(0)},${sat},${com})`);
}

process.stdout.write(`begin; select set_config('app.user_id', ${q(actor)}, true), set_config('app.project_id', ${q(project)}, true);
do $$ declare r record; st text[]; k int; n int; p text[]; begin
for r in select v.id::uuid as id, v.h_start::float8 as h_start, v.h_end::float8 as h_end, v.score::smallint as score, v.comment::text as comment, case v.sc ${map} end as steps
  from (values ${rows.join(",")}) v(id, sc, h_start, h_end, score, comment) loop
  st := string_to_array(r.steps, ','); n := array_length(st, 1);
  for k in 1..n loop
    p := string_to_array(st[k], ':');
    perform app.transition_order(r.id, p[1], p[2], p[3], now() - make_interval(secs => (r.h_start - (r.h_start - r.h_end) * (k - 1) / greatest(n - 1, 1)) * 3600), ${q(actor)});
  end loop;
  if r.score is not null then
    insert into satisfaction_responses (organization_id, project_id, order_id, score, comment, recorded_by) select organization_id, project_id, id, r.score, r.comment, ${q(actor)} from orders where id = r.id;
  end if;
end loop; end $$;
commit;
select platform_status, shipping_status, payment_status, count(*) from order_status where project_id = ${q(project)} group by 1, 2, 3 order by 4 desc;
`);
