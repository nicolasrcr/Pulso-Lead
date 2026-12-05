import { useState } from "react";
import type { TagSummary } from "../api";
import { formatBps, formatBrl } from "../format";
import { ActionMsg, Badge, Button, byNum, byText, Card, Field, fmtDate, Input, Table, useAction, useLoad } from "../ui";
import type { PageProps } from "./types";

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
    <Card title="Tags" actions={<Button kind="secondary" onClick={list.reload}>Atualizar</Button>}>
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
  );
}
