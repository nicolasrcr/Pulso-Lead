import { useEffect, useState } from "react";
import type React from "react";
import { posPagoV1 } from "@pulso/templates";
import { readableOn } from "@pulso/ui";
import type { OrderRow, TagSummary } from "../api";
import { Avatar } from "../avatar";
import { orderEta } from "../eta";
import { formatBps, formatBrl } from "../format";
import { ActionMsg, Badge, Button, byNum, byText, Card, Field, fmtDate, Input, Notice, Table, useAction, useLoad } from "../ui";
import type { PageProps } from "./types";

const COLUMNS = posPagoV1.collection ?? [];
const COLLECTION_TAGS = new Set(COLUMNS.map((c) => c.tag));
const categoryOf = (key: string) => posPagoV1.axes.shipping.statuses.find((s) => s.key === key)?.category;
const shippingLabel = (key: string) => posPagoV1.axes.shipping.statuses.find((s) => s.key === key)?.label ?? key;
const REFRESH_MS = 15_000;

/** Kanban de cobrança: cada coluna é uma tag do template (Pagar Hoje, Acordo…). Mover troca a tag de cobrança do pedido. */
function CollectionBoard({ api, projectId, caps, summary, onChanged }: Pick<PageProps, "api" | "projectId" | "caps"> & { summary: TagSummary[]; onChanged: () => void }) {
  const [version, setVersion] = useState(0);
  const board = useLoad(async () => {
    const parts = await Promise.all(COLUMNS.map((c) => api.orders(undefined, { tag: c.tag })));
    return Object.fromEntries(COLUMNS.map((c, i) => [c.key, parts[i]!])) as Record<string, { orders: OrderRow[]; nextCursor: string | null }>;
  }, [api, projectId, version]);
  const act = useAction();
  const canMove = caps.includes("orders.edit");
  // Atualização automática enquanto a aba está visível (outros cobradores movem cartões ao mesmo tempo).
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) { setVersion((v) => v + 1); onChanged(); } }, REFRESH_MS);
    return () => clearInterval(t);
  }, [onChanged]);
  const move = (o: OrderRow, target: string) => act.run(async () => {
    const tags = o.tags.filter((t) => !COLLECTION_TAGS.has(t));
    await api.updateTags(o.id, target ? [...tags, target] : tags, o.tags);
    setVersion((v) => v + 1); onChanged();
  }, target ? `${o.customerName ?? "Pedido"} movido para ${target}.` : `${o.customerName ?? "Pedido"} saiu da cobrança.`);

  return (
    <section aria-label="Kanban de cobrança">
      <ActionMsg msg={act.msg} />
      {board.error && <Notice kind="error">{board.error}</Notice>}
      <div className="orders-board" role="region" aria-label="Quadro de cobrança" tabIndex={0}>
        {COLUMNS.map((c) => {
          const s = summary.find((t) => t.tag === c.tag);
          const cards = board.data?.[c.key]?.orders ?? [];
          return (
            <section key={c.key} aria-label={c.label} style={{ "--col": c.color, "--on-col": readableOn(c.color) } as React.CSSProperties}>
              <h3>
                <span className="col-title" title={c.label}><span>{c.label}</span> <span className="col-count">{s?.orders ?? 0}</span></span>
                <span className="col-sum" title={`Valor dos pedidos em ${c.label}`}>{formatBrl(s?.cents ?? 0)}</span>
              </h3>
              {board.loading && !board.data && <span className="ui-skeleton" />}
              {board.data && cards.length === 0 && <p className="ui-field-note">Nenhum pedido.</p>}
              {cards.map((o) => {
                const eta = orderEta(o, categoryOf(o.shipping));
                return (
                  <article key={o.id} className="order-card collection-card">
                    <div className="order-card-head"><strong>{o.customerName ?? o.externalId ?? o.id}</strong><Avatar name={o.sellerName} url={o.sellerAvatar} /></div>
                    <span className="order-card-product">{[o.productName, o.planName].filter(Boolean).join(" · ") || "Produto não informado"}</span>
                    <strong className="collection-value">{formatBrl(o.totalCents)}</strong>
                    <small>Pedido realizado em {fmtDate(o.createdAt)}</small>
                    <small>{o.customerPhone ?? "Sem telefone"}</small>
                    <span className="order-card-badges">
                      {o.shipping !== "sem_status" && <Badge>{shippingLabel(o.shipping)}</Badge>}
                      {o.tags.filter((t) => !COLLECTION_TAGS.has(t)).map((t) => <Badge key={t} tone="warn">#{t}</Badge>)}
                    </span>
                    {eta && <span className="order-eta" data-tone={eta.tone} title={eta.detail}>{eta.text}</span>}
                    {canMove && (
                      <label className="ui-field collection-move"><span>Mover para</span>
                        <select value={c.tag} disabled={act.busy} onChange={(e) => move(o, e.target.value)}>
                          {COLUMNS.map((x) => <option key={x.key} value={x.tag}>{x.label}</option>)}
                          <option value="">Tirar da cobrança</option>
                        </select>
                      </label>
                    )}
                  </article>
                );
              })}
              {board.data?.[c.key]?.nextCursor && <p className="ui-field-note">Mostrando os mais recentes. Use "Ver pedidos" na tabela abaixo para ver todos.</p>}
            </section>
          );
        })}
      </div>
      <p className="ui-field-note">Para colocar um pedido na cobrança, use "Gerenciar tags" no detalhe do pedido e escolha uma das colunas acima.</p>
    </section>
  );
}

/** Tags: etiquetas usadas nos pedidos, com volume, valor e taxa de pagamento. Clicar abre os pedidos já filtrados. */
export function Tags({ api, projectId, caps }: PageProps) {
  const list = useLoad(() => api.tags(), [api, projectId]);
  const [term, setTerm] = useState("");
  const [editing, setEditing] = useState<{ tag: string; to: string } | null>(null);
  const act = useAction();
  const manage = caps.includes("orders.edit") && caps.includes("orders.read_all");
  const rows = (list.data?.tags ?? []).filter((t) => !term || t.tag.toLocaleLowerCase("pt-BR").includes(term.trim().toLocaleLowerCase("pt-BR")));
  const totals = rows.reduce((a, t) => ({ orders: a.orders + t.orders, cents: a.cents + t.cents }), { orders: 0, cents: 0 });
  const toValid = !!editing && editing.to.trim().length > 0 && editing.to.length <= 50 && editing.to.trim() !== editing.tag;
  const rename = (from: string, to: string | null) => act.run(async () => {
    const r = await api.renameTag(from, to);
    setEditing(null);
    list.reload();
    return r;
  }, to === null ? `Tag "${from}" removida dos pedidos.` : `Tag "${from}" agora é "${to}".`);
  const open = (tag: string) => location.assign(`${location.pathname}?tag=${encodeURIComponent(tag)}#pedidos`);

  return (
    <>
    {COLUMNS.length > 0 && (
      <Card title="Cobrança">
        <CollectionBoard api={api} projectId={projectId} caps={caps} summary={list.data?.tags ?? []} onChanged={list.reload} />
      </Card>
    )}
    <Card title="Todas as tags" actions={<Button kind="secondary" onClick={list.reload}>Atualizar</Button>}>
      <p className="ui-field-note">Tags são etiquetas colocadas nos pedidos (no detalhe do pedido, em "Gerenciar tags"). Aqui você vê quanto cada uma movimenta e abre os pedidos dela.</p>
      <div className="order-tools">
        <Field label="Buscar tag"><Input data-search maxLength={50} value={term} onChange={(e) => setTerm(e.target.value)} /></Field>
        {list.data && <span>{rows.length} {rows.length === 1 ? "tag" : "tags"} · {totals.orders} marcações · {formatBrl(totals.cents)}</span>}
      </div>
      <ActionMsg msg={act.msg} />
      {editing && (
        <form className="order-tools" onSubmit={(e) => { e.preventDefault(); if (toValid) rename(editing.tag, editing.to.trim()); }}>
          <Field label={`Renomear "${editing.tag}" para`} hint="Se o novo nome já existir no pedido, as duas tags viram uma só.">
            <Input autoFocus maxLength={50} value={editing.to} onChange={(e) => setEditing({ ...editing, to: e.target.value })} />
          </Field>
          <Button busy={act.busy} disabled={!toValid}>Salvar</Button>
          <Button type="button" kind="secondary" onClick={() => setEditing(null)}>Cancelar</Button>
        </form>
      )}
      <Table<TagSummary>
        rows={rows}
        rowKey={(t) => t.tag}
        loading={list.loading}
        error={list.error}
        onRetry={list.reload}
        pageSize={50}
        empty={term ? "Nenhuma tag com esse nome." : "Nenhum pedido tem tags ainda."}
        cols={[
          { head: "Tag", sort: byText((t) => t.tag), cell: (t) => <button type="button" className="tag-link" onClick={() => open(t.tag)} title="Abrir pedidos com esta tag"><Badge>{t.tag}</Badge></button> },
          { head: "Pedidos", align: "right", sort: byNum((t) => t.orders), cell: (t) => t.orders },
          { head: "Pagos", align: "right", sort: byNum((t) => t.paid), cell: (t) => `${t.paid} (${formatBps(t.orders ? Math.round((t.paid * 10000) / t.orders) : 0)})` },
          { head: "Valor", align: "right", sort: byNum((t) => t.cents), cell: (t) => formatBrl(t.cents) },
          { head: "Último uso", sort: byText((t) => t.lastUsedAt), cell: (t) => fmtDate(t.lastUsedAt) },
          { head: "Ações", cell: (t) => (
            <span className="order-card-badges">
              <Button kind="secondary" onClick={() => open(t.tag)}>Ver pedidos</Button>
              {manage && <Button kind="secondary" disabled={act.busy} onClick={() => setEditing({ tag: t.tag, to: t.tag })}>Renomear</Button>}
              {manage && <Button kind="danger" disabled={act.busy} onClick={() => { if (confirm(`Remover a tag "${t.tag}" de ${t.orders} pedido(s)?`)) rename(t.tag, null); }}>Remover</Button>}
            </span>
          ) },
        ]}
      />
    </Card>
    </>
  );
}
