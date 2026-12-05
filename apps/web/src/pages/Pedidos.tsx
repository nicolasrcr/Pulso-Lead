import { Satisfacao } from "./Satisfacao";
import { fillEmpty, lookupNote, useCepLookup, useCnpjLookup } from "../lookup";
import { useEffect, useRef, useState } from "react";
import { isValidCpf } from "@pulso/domain";
import { exceptionBuckets,posPagoV1 } from "@pulso/templates";
import { ApiError, type OrderDetail, OrderRow as OrderRowT } from "../api";
import { formatBrl } from "../format";
import { parseBrDateTimeLocal, parseMoneyToCents } from "../rules";
import { ActionMsg, Badge, Button, Card, saveTextFile, Field, fmtDate, humanize, Input, Notice, Select, Table, useAction, useLoad } from "../ui";
import { JtBadge } from "../jt";
import { initials, orderEta } from "../eta";
import { ACCEPT, MAX_ATTACHMENTS, OrderAttachments, fileProblem } from "../attachments";
import { UserError } from "../errors";
import type { PageProps } from "./types";

const label = (axis: "platform" | "payment" | "shipping", key: string) => posPagoV1.axes[axis].statuses.find((s) => s.key === key)?.label ?? humanize(key);
const categoryOf = (key: string) => posPagoV1.axes.shipping.statuses.find((s) => s.key === key)?.category;
const LOGISTICS = { transportadora: "Transportadora", correios: "Correios" } as const;
const LIVE_MS = 10_000;
const nextOf = (axis: "platform" | "payment", from: string) => posPagoV1.axes[axis].transitions.filter((t) => t.from === from).map((t) => t.to);

export function Pedidos({ api, projectId, caps, me, returnsOnly = false, exceptions=false }: PageProps & { returnsOnly?: boolean;exceptions?:boolean }) {
  const [filters, setFilters] = useState<Record<string, string>>(() => {
    if (typeof window === "undefined") return {};
    const params = new URLSearchParams(location.search);
    const initial: Record<string, string> = {
      ...Object.fromEntries(
        [...params].filter(([k]) =>
          [
            "from",
            "to",
            "productId",
            "planId",
            "actorId","tag","operation","paymentType","uf","sync","logistics",
            "carrierId",
            "payment",
            "platform",
            "shipping",
            "preset",
            "bucket",
          ].includes(k),
        ),
      ),
      ...(returnsOnly ? { preset: "returned" } : {}),
    };
    return initial;
  });
  const [search, setSearch] = useState("");
  const [tag,setTag]=useState(filters.tag??"");
  const [term, setTerm] = useState("");
  const [view, setView] = useState<"board" | "table">(() =>
    exceptions ? "board" : filters.preset ? "table" : (me?.projects.find((p) => p.id === projectId)?.ordersView ?? "board"),
  );
  const [creating, setCreating] = useState(false);
  const [version, refresh] = useState(0);
  const options = useLoad(
    async () => ({
      catalog: caps.some((c) =>
        ["products.manage", "orders.create", "orders.edit", "orders.read_all", "dashboard.full"].includes(c),
      )
        ? await api.products()
        : null,
      team: caps.includes("users.manage") ? await api.members(projectId) : null,
      carriers: caps.includes("users.manage") ? await api.carriers() : null,
    }),
    [api, projectId],
  );
  const apply = (key: string, value: string) => {
    const next = { ...filters };
    if (value) next[key] = value;
    else delete next[key];
    setFilters(next);
    const url = new URL(location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    history.replaceState(null, "", url);
  };
  const query = { ...filters,...(exceptions?{board:"exceptions"}:{}), ...(term ? { search: term } : {}) };
  const counts = useLoad(() => api.kanban(query), [api, JSON.stringify(query), version]);
  const download = useAction();
  const admin = !!(me?.user.platformAdmin || me?.memberships.some((m) => m.status === "approved" && (m.role === "org_admin" && m.organizationId === me.projects.find((p) => p.id === projectId)?.organizationId || m.role === "project_admin" && m.projectId === projectId)));
  // Kanban ao vivo: a cada 10 s (e ao voltar para a aba) confere o carimbo do recorte; se mudou, recarrega colunas e totais.
  const stamp = useRef<string | undefined>(undefined);
  useEffect(() => { if (counts.data?.stamp) stamp.current = counts.data.stamp; }, [counts.data]);
  const queryKey = JSON.stringify(query);
  useEffect(() => {
    if (view !== "board") return;
    let alive = true, busy = false;
    const tick = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const k = await api.kanban(query);
        if (alive && k.stamp && stamp.current && k.stamp !== stamp.current) { stamp.current = k.stamp; refresh((v) => v + 1); }
      } catch { /* falha passageira: tenta no próximo ciclo */ } finally { busy = false; }
    };
    const timer = setInterval(tick, LIVE_MS);
    const onVisible = () => { if (!document.hidden) void tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { alive = false; clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, queryKey, view]);
  return (
    <Card
      title={exceptions?"Frustrações":returnsOnly ? "Devoluções" : "Pedidos"}
      actions={
        <>
          {!exceptions && !returnsOnly && caps.includes("orders.create") && (
            <Button onClick={() => setCreating(!creating)}>{creating ? "Fechar" : "Novo pedido"}</Button>
          )}
          <Button kind="secondary" onClick={() => refresh((v) => v + 1)}>
            Atualizar
          </Button>
        </>
      }
    >
      {exceptions && <OverdueDays api={api} projectId={projectId} me={me} admin={admin} />}
      {!exceptions && !returnsOnly && admin && <DeliveryDays api={api} projectId={projectId} me={me} onSaved={() => refresh((v) => v + 1)} />}
      {creating && (
        <NewOrder
          api={api}
          onDone={() => {
            setCreating(false);
            refresh((v) => v + 1);
          }}
        />
      )}
      <form
        className="order-tools"
        onSubmit={(e) => {
          e.preventDefault();
          setTerm(search.trim());
        }}
      >
        <Field label={returnsOnly?"Cliente, pedido, devolução ou rastreio":"Cliente ou referência do pedido"}>
          <Input data-search aria-keyshortcuts="/" maxLength={120} value={search} onChange={(e) => setSearch(e.target.value)} />
        </Field>
        <Button disabled={search.trim()===term}>Pesquisar</Button>
      </form>
      <details className="order-filter-panel">
        <summary>Filtros</summary>
        <div className="order-filters">
          {(["from", "to"] as const).map((key, i) => (
            <Field key={key} label={i ? "Até" : "De"}>
              <Input type="date" value={filters[key] ?? ""} onChange={(e) => apply(key, e.target.value)} />
            </Field>
          ))}
          {(["platform", "shipping", "payment"] as const).map((axis, i) => (
            <Field key={axis} label={["Plataforma", "Transporte", "Pagamento"][i]!}>
              <Select value={filters[axis] ?? ""} onChange={(e) => apply(axis, e.target.value)}>
                <option value="">Todos</option>
                {posPagoV1.axes[axis].statuses.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>
          ))}
          <form onSubmit={e=>{e.preventDefault();apply("tag",tag.trim());}}><Field label="Tag"><Input maxLength={50} value={tag} onChange={e=>setTag(e.target.value)}/></Field><Button kind="secondary">Filtrar tag</Button></form>
          <Field label="UF de destino"><Select value={filters.uf??""} onChange={e=>apply("uf",e.target.value)}><option value="">Todas</option>{"AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ").map(uf=><option key={uf}>{uf}</option>)}</Select></Field>
          {Object.entries({
            operation:{name:"Operação",items:[{id:"internal",name:"Internos"},{id:"affiliate",name:"Afiliados"}]},
            paymentType:{name:"Modalidade",items:[{id:"after",name:"Pós-pago"},{id:"pre",name:"Antecipado"}]},
            sync:{name:"Rastreio",items:[{id:"yes",name:"Sincronizado"},{id:"no",name:"Não sincronizado"}]},
            logistics:{name:"Logística",items:[{id:"transportadora",name:"Transportadora"},{id:"correios",name:"Correios"}]},
            productId: { name: "Produto", items: options.data?.catalog?.products },
            planId: { name: "Plano", items: options.data?.catalog?.plans },
            actorId: { name: "Criado por", items: options.data?.team?.members.map((m) => ({ id: m.userId, name: m.name })) },
            carrierId: {
              name: "Transportadora",
              items: options.data?.carriers?.carriers.map((c) => ({ id: c.id, name: c.carrierKey })),
            },
            bucket: { name: "Coluna", items: (exceptions?exceptionBuckets:posPagoV1.kanban).map((k) => ({ id: k.key, name: k.label })) },
            preset: {
              name: "Recorte",
              items: [
                { id: "paid", name: "Pagos" },
                { id: "overdue", name: "Inadimplentes" },
                { id: "delivered", name: "Entregues" },
                { id: "returned", name: "Devoluções" },
              ],
            },
          }).map(
            ([key, opt]) =>
              opt.items &&
              !(returnsOnly && key === "preset") && (
                <Field key={key} label={opt.name}>
                  <Select value={filters[key] ?? ""} onChange={(e) => apply(key, e.target.value)}>
                    <option value="">Todos</option>
                    {opt.items.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              ),
          )}
        </div>
        {options.error && <Notice kind="error">{options.error}</Notice>}
      </details>
      <div className="order-tools">
        <Button kind="secondary" aria-pressed={view === "board"} onClick={() => setView("board")}>
          Quadro
        </Button>
        <Button kind="secondary" aria-pressed={view === "table"} onClick={() => setView("table")}>
          Tabela
        </Button>
        {(caps.includes("orders.read_all") || caps.includes("reports.read")) && (
          <Button
            kind="secondary"
            disabled={download.busy}
            onClick={() =>
              download.run(async () => {
                const file = await api.downloadOrders(query);
                saveTextFile(file.filename, file.text);
              })
            }
          >
            Exportar recorte
          </Button>
        )}
        {counts.data && !counts.loading && <span>{counts.data.total} pedidos no recorte{counts.data.totalCents !== undefined && ` · ${formatBrl(counts.data.totalCents)}`}</span>}
        {view === "board" && <span className="live-dot" title="O quadro confere mudanças a cada 10 segundos">Ao vivo</span>}
      </div>
      <ActionMsg msg={download.msg} />
      {counts.error && <Notice kind="error">{counts.error}</Notice>}
      <OrderResults
        key={JSON.stringify([query, view])}
        api={api}
        caps={caps}
        query={query}
        version={version}
        refresh={() => refresh((v) => v + 1)}
        view={view}

        counts={counts.loading ? [] : (counts.data?.buckets ?? [])}
      />
    </Card>
  );
}

export function Frustracoes(props:PageProps){return <Pedidos {...props} exceptions/>;}

export function Devolucoes(props: PageProps) {
  return <Pedidos {...props} returnsOnly />;
}

/** Ações rápidas do cartão: só transições que o modelo permite a partir do status atual e que a permissão do usuário cobre.
 *  A API decide de novo (canTransitionAxis + capabilities); aqui só evitamos mostrar o que daria 403/400. */
function CardMenu({ api, caps, order, onOpen, onChanged }: { api: PageProps["api"]; caps: string[]; order: { id: string; platform: string; payment: string; externalId?: string | null }; onOpen: () => void; onChanged: () => void }) {
  const act = useAction();
  const ref = useRef<HTMLDetailsElement>(null);
  const all = caps.includes("orders.status.all");
  const moves = [
    ...(all ? posPagoV1.axes.platform.transitions.filter((t) => t.from === order.platform).map((t) => ({ axis: "platform" as const, ...t })) : []),
    ...(all || caps.includes("billing.status") ? posPagoV1.axes.payment.transitions.filter((t) => t.from === order.payment).map((t) => ({ axis: "payment" as const, ...t })) : []),
  ];
  const run = (axis: "platform" | "payment", from: string, to: string) => act.run(async () => {
    await api.transition(order.id, axis, from, to);
    if (ref.current) ref.current.open = false;
    onChanged();
  });
  return (
    <details className="order-card-menu" ref={ref}>
      <summary aria-label="Ações do pedido" title="Ações do pedido">⋯</summary>
      <div role="menu">
        <button role="menuitem" type="button" onClick={() => { if (ref.current) ref.current.open = false; onOpen(); }}>Ver detalhes</button>
        <button role="menuitem" type="button" onClick={() => { void navigator.clipboard?.writeText(order.externalId ?? order.id); if (ref.current) ref.current.open = false; }}>Copiar nº do pedido</button>
        {moves.map((m) => (
          <button role="menuitem" type="button" key={`${m.axis}:${m.to}`} disabled={act.busy} onClick={() => run(m.axis, m.from, m.to)}>
            {m.axis === "payment" ? "Pagamento: " : "Mover para: "}{label(m.axis, m.to)}
          </button>
        ))}
        {act.msg?.kind === "error" && <small role="alert">{act.msg.text}</small>}
      </div>
    </details>
  );
}

/** Avatar do vendedor: foto quando houver (https), senão as iniciais. */
function Avatar({ name, url }: { name?: string | null; url?: string | null }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="seller-avatar" title={name ? `Vendedor: ${name}` : "Vendedor não identificado"} aria-hidden="true">
      {url && !broken ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : initials(name)}
    </span>
  );
}

/** Prazo padrão de entrega por logística (base da previsão de chegada dos cartões). Só admin. */
function DeliveryDays({ api, projectId, me, onSaved }: { api: PageProps["api"]; projectId: string; me: PageProps["me"]; onSaved: () => void }) {
  const current = me.projects.find((p) => p.id === projectId)?.deliveryDays ?? { transportadora: 7, correios: 10 };
  const [t, setT] = useState(String(current.transportadora));
  const [c, setC] = useState(String(current.correios));
  const act = useAction();
  const ok = (v: string) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 90; };
  return (
    <details className="order-filter-panel">
      <summary>Prazos de entrega (previsão de chegada)</summary>
      <form className="order-tools" onSubmit={(e) => { e.preventDefault(); act.run(async () => {
        await api.setDeliveryDays(projectId, { transportadora: Number(t), correios: Number(c) });
        window.dispatchEvent(new Event("pulso:project-settings"));
        onSaved();
      }, "Prazos salvos. A previsão dos cartões foi recalculada."); }}>
        <Field label="Transportadora (dias)" error={ok(t) ? null : "De 1 a 90 dias."}><Input type="number" min={1} max={90} inputMode="numeric" value={t} onChange={(e) => setT(e.target.value)} style={{ maxWidth: "8rem" }} /></Field>
        <Field label="Correios (dias)" error={ok(c) ? null : "De 1 a 90 dias."}><Input type="number" min={1} max={90} inputMode="numeric" value={c} onChange={(e) => setC(e.target.value)} style={{ maxWidth: "8rem" }} /></Field>
        <Button kind="secondary" busy={act.busy} disabled={!ok(t) || !ok(c) || (Number(t) === current.transportadora && Number(c) === current.correios)}>Salvar prazos</Button>
        <ActionMsg msg={act.msg} />
      </form>
      <p className="ui-field-note">Previsão = data de envio agendada (ou do pedido) + prazo. O prazo informado no pedido tem prioridade.</p>
    </details>
  );
}

/** Prazo para frustração (Configurações > Pedidos na referência V2): dias após a entrega sem pagamento. */
function OverdueDays({ api, projectId, me, admin }: { api: PageProps["api"]; projectId: string; me: PageProps["me"]; admin: boolean }) {
  const current = me.projects.find((p) => p.id === projectId)?.overdueDays ?? 15;
  const [days, setDays] = useState(String(current));
  const act = useAction();
  const n = Number(days);
  const valid = Number.isInteger(n) && n >= 1 && n <= 180;
  if (!admin) return <p className="ui-field-note">Pedidos entregues e não pagos viram frustrados após {current} dias.</p>;
  return (
    <form className="order-tools" onSubmit={(e) => { e.preventDefault(); act.run(async () => {
      await api.setOverdueDays(projectId, n);
      window.dispatchEvent(new Event("pulso:project-settings"));
    }, `Prazo atualizado para ${n} dias. Vale a partir da próxima verificação (a cada hora).`); }}>
      <Field label="Prazo para frustração (dias após a entrega sem pagamento)" error={days && !valid ? "Informe de 1 a 180 dias." : null}>
        <Input type="number" min={1} max={180} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} style={{ maxWidth: "8rem" }} />
      </Field>
      <Button kind="secondary" busy={act.busy} disabled={!valid || n === current}>Salvar prazo</Button>
      <ActionMsg msg={act.msg} />
    </form>
  );
}

function OrderResults({
  api,
  caps,
  query,
  version,
  refresh,
  view,
  counts,

}: {
  api: PageProps["api"];
  caps: string[];
  query: Record<string, string>;
  version: number;
  refresh: () => void;
  view: "board" | "table";

  counts: { key: string; label: string; count: number; cents?: number }[];
}) {
  const [sel, setSel] = useState<string | null>(null);
  const [columnPages,setColumnPages]=useState<Record<string,{rows:OrderRowT[];next:string|null}>>({});
  const [page, setPage] = useState<{ rows: OrderRowT[]; next: string | null } | null>(null);
  const fetchOrders = view === "table" ? api.reportOrders : api.orders;
  const list = useLoad(() => fetchOrders(undefined, query), [fetchOrders, version]);
  const more1 = useAction();
  useEffect(() => {setPage(null);setColumnPages({});}, [list.data]);
  const rows = page?.rows ?? list.data?.orders ?? [];
  const next = page ? page.next : list.data?.nextCursor;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (sel) dialog.current?.showModal();
  }, [sel]);
  return (
    <>
      {list.error && <Notice kind="error">{list.error}</Notice>}
      {list.loading && <Notice>Carregando pedidos…</Notice>}
      {view === "board" ? (
        <div className="orders-board" role="region" aria-label="Quadro de pedidos" tabIndex={0}>
          {(query.board==="exceptions"?exceptionBuckets:posPagoV1.kanban)
            .filter((k) => !query.bucket || k.key === query.bucket)
            .map((k) => {
              const part=columnPages[k.key];
              const cards = part?.rows??rows.filter((o) => o.buckets.includes(k.key));
              const bucket = counts.find((c) => c.key === k.key);
              const total = bucket?.count;
              return (
                <section key={k.key} aria-label={k.label}>
                  <h3>
                    <span className="col-title" title={k.label}><span>{k.label}</span> <span className="col-count">{total ?? "…"}</span></span>
                    <span className="col-sum" title={`Valor dos pedidos em ${k.label}`}>{bucket?.cents !== undefined ? formatBrl(bucket.cents) : "…"}</span>
                  </h3>
                  {cards.map((o) => (
                    <article className="order-card-wrap" key={o.id}>
                    <button className="order-card" onClick={() => setSel(o.id)} aria-label={`Abrir pedido de ${o.customerName ?? o.externalId ?? o.id}`}>
                      <div className="order-card-head">
                        <strong>{o.customerName ?? o.externalId ?? o.id}</strong>
                        <Avatar name={o.sellerName} url={o.sellerAvatar} />
                      </div>
                      {o.scheduledFor && <small className="order-card-strong">Envio agendado: {o.scheduledFor.split("-").reverse().join("/")}</small>}
                      <span className="order-card-product">{[o.productName, o.planName].filter(Boolean).join(" · ") || "Produto não informado"} · <span className="nowrap">{formatBrl(o.totalCents)}</span></span>
                      <small>Pedido realizado em {fmtDate(o.createdAt)}</small>
                      <small>Vendedor: {o.sellerName ?? "Sem identificação"}{o.sellerIsAffiliate ? " (afiliado)" : ""}</small>
                      <small>{o.customerPhone??"Sem telefone"}</small>
                      <span className="order-card-badges">
                        {o.logisticsType && <Badge>{LOGISTICS[o.logisticsType]}</Badge>}
                        {o.shipping !== "sem_status" && <Badge>{label("shipping", o.shipping)}</Badge>}
                        {["entregue", "entregue_caixa"].includes(o.shipping) && ["sem_status", "pendente"].includes(o.payment)
                          ? <Badge tone="warn">Pagamento pendente</Badge>
                          : o.payment !== "sem_status" && <Badge tone={o.payment === "pago" ? "ok" : "muted"}>{label("payment", o.payment)}</Badge>}
                      </span>
                      {(() => { const eta = orderEta(o, categoryOf(o.shipping)); return eta && <span className="order-eta" data-tone={eta.tone} title={eta.detail}>{eta.text}</span>; })()}
                      {o.tags?.length>0 && <span className="order-card-badges" aria-label="Tags">{o.tags.map(t=><Badge key={t} tone="warn">#{t}</Badge>)}</span>}
                      <small className="order-card-foot">
                        {o.trackingSynced ? "Rastreio atualizado em" : "Sem sincronização confirmada"}{" "}
                        {o.trackingSyncedAt && fmtDate(o.trackingSyncedAt)}
                      </small>
                    </button>
                    <CardMenu api={api} caps={caps} order={o} onOpen={() => setSel(o.id)} onChanged={refresh} />
                    </article>
                  ))}
                  {total === 0 && <small>Nenhum pedido</small>}
                  {(part?part.next:total!==undefined && total>cards.length) && (
                    <Button kind="secondary" disabled={more1.busy || list.loading} onClick={()=>more1.run(async()=>{
                      const result=await api.orders(part?.next??undefined,{...query,bucket:k.key,limit:String(part?50:Math.min(200,cards.length+50))});
                      setColumnPages(p=>({...p,[k.key]:{rows:[...(part?.rows??[]),...result.orders],next:result.nextCursor}}));
                    })}>Carregar mais em {k.label}</Button>
                  )}
                </section>
              );
            })}
        </div>
      ) : (
        <Table
          rows={rows}
          rowKey={(o) => o.id}
          empty="Nenhum pedido."
          cols={[
            { head: "Criado", cell: (o) => fmtDate(o.createdAt) },
            {
              head: "Cliente",
              cell: (o) => (
                <button onClick={() => setSel(o.id)} style={{ all: "unset", cursor: "pointer", color: "var(--color-brand)" }}>
                  {o.customerName ?? "-"}
                </button>
              ),
            },
            {head:"Pedido",cell:o=>o.externalId??o.id},
            {head:"Autor",cell:o=>o.authorName??"Sem identificação"},
            {head:"Produto",cell:o=>o.productName??"-"},
            {head:"Logística",cell:o=>o.logisticsType?LOGISTICS[o.logisticsType]:"-"},
            {head:"Previsão",cell:o=>orderEta(o,categoryOf(o.shipping))?.text??"-"},
            {head:"Pago em",cell:o=>fmtDate(o.paidAt)},
            ...(query.preset==="returned"?[
              {head:"Devolução",cell:(o:OrderRowT)=>o.returnId??"-"},
              {head:"Rastreio",cell:(o:OrderRowT)=>o.trackingCode?<JtBadge text={o.trackingCode}/>:"-"},
              {head:"Qtd. devolvida",cell:(o:OrderRowT)=>o.qtyReturned??0},
              {head:"Qtd. descartada",cell:(o:OrderRowT)=>o.qtyDiscarded??0},
              {head:"Registrada em",cell:(o:OrderRowT)=>fmtDate(o.returnedAt)}
            ]:[]),
            { head: "Telefone", cell: (o) => o.customerPhone ?? "-" },
            { head: "Total", align: "right", cell: (o) => formatBrl(o.totalCents) },
            { head: "Plataforma", cell: (o) => <Badge>{label("platform", o.platform)}</Badge> },
            {
              head: "Pagamento",
              cell: (o) => <Badge tone={o.payment === "pago" ? "ok" : "muted"}>{label("payment", o.payment)}</Badge>,
            },
            { head: "Transporte", cell: (o) => <Badge>{label("shipping", o.shipping)}</Badge> },
          ]}
        />
      )}
      {view==="table" && next && (
        <Button
          kind="secondary"
          disabled={more1.busy}
          onClick={() =>
            more1.run(async () => {
              const r = await fetchOrders(next, query);
              setPage({ rows: [...rows, ...r.orders], next: r.nextCursor });
            })
          }
        >
          Carregar mais
        </Button>
      )}
      <ActionMsg msg={more1.msg} />
      {sel && (
        <dialog className="order-detail" ref={dialog} onClose={() => setSel(null)} aria-label="Detalhe do pedido">
          <OrderPanel key={sel} api={api} id={sel} caps={caps} onClose={() => dialog.current?.close()} onChanged={refresh} />
        </dialog>
      )}
    </>
  );
}

function NewOrder({ api, onDone }: { api: PageProps["api"]; onDone: () => void }) {
  const cat = useLoad(() => api.products(), [api]);
  const aff = useLoad(() => api.affiliates().catch(() => ({ affiliates: [] })), [api]);
  const act = useAction();
  const [f, setF] = useState({ scheduledFor:"", externalId:"", complement:"", planId: "", affiliateId: "", name: "", cpf: "", phone: "", email: "", total: "", zip: "", uf: "", city: "", street: "", number: "", district: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const cep = useCepLookup(api, f.zip, (d) => setF((prev) => fillEmpty(prev, { uf: d.uf, city: d.city, street: d.street, district: d.district })));
  const [cpfChecked,setCpfChecked]=useState("");
  const [product,setProduct]=useState("");
  const [afterPay,setAfterPay]=useState(true);
  const [noEmail,setNoEmail]=useState(false);
  const [noNumber,setNoNumber]=useState(false);
  const [deliveryMode,setDeliveryMode]=useState<"delivery"|"pickup">("delivery");
  const [logistics,setLogistics]=useState<"transportadora"|"correios">("transportadora");
  const [days,setDays]=useState("");
  const daysN=days?Number(days):undefined;
  const daysOk=daysN===undefined || (Number.isInteger(daysN) && daysN>=1 && daysN<=90);
  const [files,setFiles]=useState<File[]>([]);
  const fileErrors=files.map(fileProblem).filter(Boolean) as string[];
  // uploaded: anexos que já subiram para o pedido desta intenção; reenviar após falha manda só os que faltam.
  const intent=useRef({body:"",key:"",orderId:"",uploaded:new Set<string>()});
  const fileKey=(x:File)=>`${x.name}|${x.size}|${x.lastModified}`;
  const cents = f.total ? parseMoneyToCents(f.total) : undefined;
  const total=cents!=null && cents>2147483647?null:cents;
  const plan = cat.data?.plans.find((p) => p.id === f.planId);
  return (
    <form onSubmit={(e) => { e.preventDefault(); act.run(async () => {
      const body = {logisticsType:deliveryMode==="pickup"?"correios" as const:logistics,deliveryDays:daysN,afterPay,scheduledFor:f.scheduledFor || undefined,externalId:f.externalId || undefined, planId: f.planId, affiliateId: f.affiliateId || undefined, totalCents: total ?? undefined,
        customer: { name: f.name, cpf: f.cpf || undefined, phone: f.phone || undefined, email: noEmail ? undefined : f.email || undefined,
          address: { zip: f.zip, uf: f.uf.toUpperCase(), city: f.city, street: f.street, number: noNumber ? "S/N" : f.number, district: f.district, complement: f.complement, deliveryMode } } };
      const snapshot=JSON.stringify(body);
      if (snapshot!==intent.current.body) intent.current={body:snapshot,key:crypto.randomUUID(),orderId:"",uploaded:new Set()};
      // Mesma chave idempotente: reenviar após uma falha de anexo não duplica o pedido.
      const created = await api.createOrder(body,intent.current.key);
      intent.current.orderId = created.id;
      const failed: string[] = [];
      for (const file of files) {
        if (intent.current.uploaded.has(fileKey(file))) continue;
        try { await api.uploadAttachment(created.id, file); intent.current.uploaded.add(fileKey(file)); } catch { failed.push(file.name); }
      }
      if (failed.length) throw new UserError(`Pedido criado, mas ${failed.length === 1 ? "o anexo" : "os anexos"} ${failed.join(", ")} não ${failed.length === 1 ? "foi enviado" : "foram enviados"}. Anexe pelo detalhe do pedido.`);
      onDone();
    }, "Pedido criado."); }} style={{ marginBottom: "var(--space-4)" }}>
      <div className="new-order-grid">
        <h3 className="form-section">Cliente</h3>
        <Field label="Nome"><Input required value={f.name} onChange={set("name")} /></Field>
        <Field label="WhatsApp"><Input value={f.phone} onChange={set("phone")} inputMode="tel" autoComplete="tel" /></Field>
        <Field label="CPF"><Input value={f.cpf} onChange={set("cpf")} inputMode="numeric" aria-invalid={!!f.cpf && !isValidCpf(f.cpf)} />{f.cpf && !isValidCpf(f.cpf) && <small>CPF inválido</small>}</Field>
        <div><Button type="button" kind="secondary" disabled={!f.cpf} onClick={()=>setCpfChecked(f.cpf)}>Validar CPF</Button>{cpfChecked===f.cpf && !!cpfChecked && <Notice kind={isValidCpf(f.cpf)?"ok":"error"}>{isValidCpf(f.cpf)?"Dígitos do CPF válidos.":"CPF inválido."}</Notice>}</div>
        <Field label="E-mail"><Input type="email" value={noEmail ? "" : f.email} disabled={noEmail} required={!noEmail} onChange={set("email")} /></Field>
        <label className="check"><input type="checkbox" checked={noEmail} onChange={(e) => setNoEmail(e.target.checked)} /> Sem e-mail</label>

        <h3 className="form-section">Endereço</h3>
        <Field label="CEP" {...lookupNote(cep, "CEP")}><Input value={f.zip} onChange={set("zip")} inputMode="numeric" autoComplete="postal-code" aria-busy={cep.status === "loading"} /></Field>
        <Field label="Modo de envio"><Select value={deliveryMode} onChange={(e) => setDeliveryMode(e.target.value as "delivery" | "pickup")}>
          <option value="delivery">Entrega no endereço</option><option value="pickup">Retirar nos Correios</option></Select></Field>
        <Field label="Rua"><Input value={f.street} onChange={set("street")} /></Field>
        <Field label="Bairro"><Input value={f.district} onChange={set("district")} /></Field>
        <Field label="Número"><Input value={noNumber ? "S/N" : f.number} disabled={noNumber} onChange={set("number")} /></Field>
        <label className="check"><input type="checkbox" checked={noNumber} onChange={(e) => setNoNumber(e.target.checked)} /> Sem número (S/N)</label>
        <Field label="Complemento"><Input value={f.complement} onChange={set("complement")}/></Field>
        <Field label="Cidade"><Input value={f.city} onChange={set("city")} /></Field>
        <Field label="UF"><Input maxLength={2} value={f.uf} onChange={set("uf")} /></Field>

        <h3 className="form-section">Produto</h3>
        <Field label="Produto"><Select required value={product} onChange={e=>{setProduct(e.target.value);setF({...f,planId:""});}}><option value="">Selecione…</option>{cat.data?.products.filter(p=>p.active).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <Field label="Tratamento (plano)" hint={product ? undefined : "Escolha o produto primeiro."}><Select disabled={!product} required value={f.planId} onChange={set("planId")}><option value="">Selecione…</option>{cat.data?.plans.filter((p) => p.active && p.productId===product).map((p) => <option key={p.id} value={p.id}>{p.name}: {formatBrl(p.priceCents)}</option>)}</Select></Field>
        <Field label="Total" hint={plan && !f.total ? `Vazio = preço do plano (${formatBrl(plan.priceCents)}).` : undefined}><Input value={f.total} onChange={set("total")} inputMode="decimal" placeholder={plan ? formatBrl(plan.priceCents) : "197,90"} aria-invalid={f.total !== "" && total === null} />{f.total && total===null && <small>Informe o valor em reais com até duas casas decimais.</small>}</Field>
        <Field label="Afiliado (opcional)"><Select value={f.affiliateId} onChange={set("affiliateId")}><option value="">Nenhum</option>{aff.data?.affiliates.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>

        <h3 className="form-section">Envio e pagamento</h3>
        <Field label="Agendamento" hint="A baixa do estoque acontece na liberação do pedido."><Input type="date" value={f.scheduledFor} onChange={set("scheduledFor")}/></Field>
        <Field label="Logística" hint={deliveryMode==="pickup"?"Retirada nos Correios usa logística Correios.":undefined}><Select value={deliveryMode==="pickup"?"correios":logistics} disabled={deliveryMode==="pickup"} onChange={e=>setLogistics(e.target.value as "transportadora"|"correios")}><option value="transportadora">Transportadora</option><option value="correios">Correios</option></Select></Field>
        <Field label="Prazo de entrega (dias)" hint="Vazio = prazo padrão do projeto para a logística." error={daysOk?null:"Informe de 1 a 90 dias."}><Input type="number" min={1} max={90} inputMode="numeric" value={days} onChange={e=>setDays(e.target.value)}/></Field>
        <label className="check" title="Desativado, o pedido é antecipado e entra em Aguardando Pagamento."><input type="checkbox" checked={afterPay} onChange={(e) => setAfterPay(e.target.checked)} /> After pay (pagamento na entrega)</label>
        {!afterPay && <Notice>Pedido antecipado: entra como Aguardando Pagamento.</Notice>}
        <Field label="Referência externa"><Input maxLength={120} value={f.externalId} onChange={set("externalId")}/></Field>

        <h3 className="form-section">Anexos</h3>
        <Field label={`Imagem (PNG/JPG até 5 MB) ou áudio, até ${MAX_ATTACHMENTS}`} error={fileErrors[0] ?? (files.length > MAX_ATTACHMENTS ? `No máximo ${MAX_ATTACHMENTS} anexos.` : null)}>
          <input type="file" multiple accept={ACCEPT} onChange={(e) => setFiles([...(e.target.files ?? [])])} />
        </Field>
        {files.length > 0 && <small>{files.map((x) => x.name).join(" · ")}</small>}
      </div>
      {cat.error && <Notice kind="error">{cat.error}</Notice>}
      <Button type="submit" disabled={!f.planId || act.busy || !daysOk || (!!f.cpf && !isValidCpf(f.cpf)) || (f.total !== "" && total === null) || fileErrors.length > 0 || files.length > MAX_ATTACHMENTS}>Cadastrar pedido</Button><ActionMsg msg={act.msg} />
    </form>
  );
}

function OrderPanel({ api, id, caps, onClose, onChanged }: { api: PageProps["api"]; id: string; caps: string[]; onClose: () => void; onChanged: () => void }) {
  const d = useLoad(() => api.order(id), [api, id]);
  const act = useAction();
  const [contact,setContact]=useState("");
  const [tagsText,setTagsText]=useState<string|null>(null);
  const [reason,setReason]=useState("");
  const [cpf, setCpf] = useState<string | null>(null);
  const o = d.data;
  const refresh = () => { d.reload(); onChanged(); };
  const can = (c: string) => caps.includes(c);
  const doTransition = (axis: "platform" | "payment", from: string, to: string) => act.run(async () => { try { await api.transition(id, axis, from, to); } catch(e) { if(e instanceof ApiError && e.status===409) refresh(); throw e; } refresh(); }, `${label(axis, to)}.`);
  return (
    <Card title={o ? `Pedido de ${o.customerName ?? "cliente"}` : "Pedido"} actions={<Button kind="secondary" onClick={onClose}>Fechar</Button>}>
      {d.loading && <Notice>Carregando pedido…</Notice>}
      {d.error && <Notice kind="error">{d.error}</Notice>}
      <ActionMsg msg={act.msg} />
      {o && <>
        <h3>Cliente</h3><p>{o.customerName} · {o.phone ?? "sem telefone"} · {o.email ?? "sem e-mail"} · CPF {cpf ?? o.cpf ?? "-"}{" "}
          {can("orders.edit") && o.cpf && !cpf && <Button kind="secondary" busy={act.busy} onClick={() => act.run(async () => setCpf((await api.revealCpf(id)).cpf))}>Revelar (auditado)</Button>}</p>
        {o.phone && can("orders.edit") && (contact?<div className="order-tools"><span>{contact}</span>
          <Button kind="secondary" onClick={()=>act.run(()=>navigator.clipboard.writeText(contact),"Telefone copiado.")}>Copiar telefone</Button>
          <a href={"https://wa.me/"+contact.replace(/\D/g,"").replace(/^(\d{10,11})$/,"55$1")} target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a></div>
          :<Button kind="secondary" busy={act.busy} onClick={()=>act.run(async()=>setContact((await api.contactPhone(id)).phone))}>Acessar telefone para contato</Button>)}
        {o.address && Object.keys(o.address).length > 0 && <><h3>Endereço</h3><p>
          {[o.address.street, o.address.number, o.address.complement, o.address.district, o.address.city && `${o.address.city}/${o.address.uf ?? ""}`, o.address.zip].filter(Boolean).join(" · ")}
          {o.address.deliveryMode === "pickup" && <> <Badge tone="warn">Retirar nos Correios</Badge></>}</p></>}
        <OrderAttachments api={api} orderId={id} canEdit={can("orders.edit") || can("orders.create")} />
        <h3>Tags</h3><p>{o.tags?.join(" · ")||"Sem tags"}</p>
        {can("orders.edit") && (tagsText===null?<Button kind="secondary" onClick={()=>setTagsText(o.tags.join(", "))}>Gerenciar tags</Button>:
          <form onSubmit={e=>{e.preventDefault();act.run(async()=>{try{await api.updateTags(id,tagsText.split(",").map(t=>t.trim()).filter(Boolean),o.tags);}finally{refresh();}setTagsText(null);},"Tags salvas.");}}>
          <Field label="Tags separadas por vírgula"><Input value={tagsText} onChange={e=>setTagsText(e.target.value)}/></Field><Button busy={act.busy}>Salvar tags</Button></form>)}
        <h3>Pedido</h3><p>{o.externalId??o.id} · {formatBrl(o.totalCents)} · {o.afterPay?"Pós-pago":"Antecipado"} {o.scheduledFor && "· Liberação em "+o.scheduledFor.split("-").reverse().join("/")}{o.logisticsType && ` · ${LOGISTICS[o.logisticsType]}`}</p>
        {(() => { if (!o.dispatchDate || !o.deliveryDays) return null; const [y,m,dd]=o.dispatchDate.split("-").map(Number); const eta=new Date(Date.UTC(y!,m!-1,dd!+o.deliveryDays)).toISOString().slice(0,10);
          const e = orderEta({ dispatchDate: o.dispatchDate, etaDate: eta, deliveryDays: o.deliveryDays, deliveredAt: o.deliveredAt }, categoryOf(o.shipping));
          return e && <p><span className="order-eta" data-tone={e.tone}>{e.text}</span> <small>{e.detail}</small></p>; })()}
        <p>Plataforma <Badge>{label("platform", o.platform)}</Badge> Pagamento <Badge>{label("payment", o.payment)}</Badge> Transporte <Badge>{label("shipping", o.shipping)}</Badge> {o.releasedAt ? <Badge tone="ok">Estoque liberado</Badge> : <Badge tone="warn">Estoque não liberado</Badge>}</p>
        <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", marginBottom: "var(--space-3)" }}>
          {can("orders.edit") && !o.releasedAt && o.platform !== "em_analise" && <Button busy={act.busy} onClick={() => act.run(async () => { await api.releaseOrder(id); refresh(); }, "Estoque liberado.")}>Liberar estoque</Button>}
          {(can("orders.status.all") || can("billing.status") || (o.ownAfterDelivery && can("orders.status.own_after_delivery"))) && nextOf("payment", o.payment).map((to) => <Button key={`p${to}`} kind="secondary" busy={act.busy} onClick={() => doTransition("payment", o.payment, to)}>Pagamento → {label("payment", to)}</Button>)}
          {(can("orders.status.all") || (o.ownAfterDelivery && can("orders.status.own_after_delivery"))) && nextOf("platform", o.platform).map((to) => <Button key={`s${to}`} kind="secondary" busy={act.busy} onClick={() => doTransition("platform", o.platform, to)}>Plataforma → {label("platform", to)}</Button>)}
          {can("orders.edit") && <>
            {["cobrado","inadimplente","frustrado"].includes(o.platform) && <><Field label="Motivo da devolução"><Input maxLength={300} value={reason} onChange={e=>setReason(e.target.value)}/></Field>
            <Button kind="secondary" busy={act.busy} onClick={() => act.run(async () => { await api.returnOrder(id, "returned",reason||undefined); refresh(); }, "Devolução registrada (estoque reposto).")}>Devolvido (repõe estoque)</Button>
            <Button kind="danger" busy={act.busy} onClick={() => { if (confirm("Registrar como descartado? O estoque não será reposto.")) act.run(async () => { await api.returnOrder(id, "discarded",reason||undefined); refresh(); }, "Devolução registrada (descartado)."); }}>Descartado</Button></>}
            <Button kind="secondary" busy={act.busy} onClick={() => act.run(async () => { await api.resendTracking(id); refresh(); }, "Rastreio reenviado.")}>Reenviar rastreio</Button></>}
        </div>
        <h3>Pagamento</h3><p>{label("payment",o.payment)} {o.paidAt && fmtDate(o.paidAt)}</p>
        <h3>Transporte</h3><p>{label("shipping",o.shipping)} {o.deliveredAt && fmtDate(o.deliveredAt)}</p>
        {o.deliveredAt && (can("orders.edit") || can("orders.read_all")) && <Satisfacao api={api} id={id} />}
        {o.trackingCode && <p><JtBadge /> · {o.trackingCode}{o.weights?.[0] && ` · peso aferido ${(o.weights[0].weightGrams / 1000).toLocaleString("pt-BR")} kg`}</p>}
        {o.platform === "em_analise" && <p role="status">Pedido em pré-análise (Reportado). Estoque e envio são liberados depois que ele for autorizado.</p>}
        {can("orders.edit") && o.platform !== "em_analise" && <Shipment api={api} id={id} onDone={refresh} />}
        {o.returnInfo && <section><h3>Devolução</h3><p>{o.returnInfo.restored?"Devolvido":"Descartado"} · {fmtDate(o.returnInfo.createdAt)} · {o.returnInfo.actorName??o.returnInfo.actorId??"Sem autor registrado"}</p><p>{o.returnInfo.reason??"Sem motivo registrado"}</p></section>}
        <h3>Histórico</h3>
        <Table rows={o.events} rowKey={(e) => `${e.at}${e.axis}${e.to}`} cols={[{ head: "Quando", cell: (e) => fmtDate(e.at) }, { head: "Eixo", cell: (e) => humanize(e.axis) }, { head: "De", cell: (e) => e.from ? humanize(e.from) : "-" }, { head: "Para", cell: (e) => humanize(e.to) }]} />
      </>}
    </Card>
  );
}

function Shipment({ api, id, onDone }: { api: PageProps["api"]; id: string; onDone: () => void }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [f, setF] = useState({ weight: "", l: "", w: "", h: "", nfNumber: "", nfSeries: "1", nfKey: "", nfDate: "", nfTax: "", type: "nfe", cteKey: "", ncm: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const [emitente, setEmitente] = useState<{ name: string; active: boolean; status: string } | null>(null);
  const emit = useCnpjLookup(api, f.nfTax, (d) => setEmitente({ name: d.tradeName || d.legalName, active: d.active, status: d.status }));
  const emitNote = emit.status === "ok" && emitente
    ? (emitente.active ? { hint: `${emitente.name} · CNPJ ativo` } : { error: `${emitente.name} · situação na Receita: ${emitente.status || "não ativa"}` })
    : lookupNote(emit, "CNPJ");
  const issuedAt = parseBrDateTimeLocal(f.nfDate);
  const grams = Math.round(Number(f.weight.replace(",", ".")) * 1000);
  const key = (v: string) => /^\d{44}$/.test(v);
  const fiscal = f.type === "nfe" || f.type === "cte";
  const docOk = f.type === "dc" ? !!f.nfNumber : f.type === "dce" ? key(f.nfKey) : key(f.nfKey) && !!f.nfNumber && /^\d{14}$/.test(f.nfTax.replace(/\D/g, "")) && (f.type !== "cte" || key(f.cteKey));
  const valid = grams > 0 && Number(f.l) > 0 && Number(f.w) > 0 && Number(f.h) > 0 && !!issuedAt && docOk;
  return (
    <div style={{ marginBottom: "var(--space-3)" }}>
      <Button kind="secondary" onClick={() => setOpen(!open)}>{open ? "Ocultar envio" : "Etiqueta / rastreio"}</Button>
      {open && <div style={{ marginTop: "var(--space-3)" }}>
        <p><JtBadge text="Envio feito pela J&T Express" /></p>
        <ActionMsg msg={act.msg} />
        <form onSubmit={(e) => { e.preventDefault(); act.run(async () => {
          const r = await api.createShipment(id, { parcel: { weightGrams: grams, lengthCm: Number(f.l), widthCm: Number(f.w), heightCm: Number(f.h) },
            invoice: { type: f.type, number: f.nfNumber, series: f.nfSeries, accessKey: f.nfKey, issuedAt, issuerTaxId: f.nfTax.replace(/\D/g, ""), ...(f.type === "cte" ? { cteKey: f.cteKey } : {}) } });
          onDone(); return r;
        }, "Etiqueta gerada."); }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: "var(--space-3)" }}>
            <Field label="Peso (kg)"><Input value={f.weight} onChange={set("weight")} inputMode="decimal" /></Field>
            <Field label="Comprimento (cm)"><Input value={f.l} onChange={set("l")} inputMode="numeric" /></Field>
            <Field label="Largura (cm)"><Input value={f.w} onChange={set("w")} inputMode="numeric" /></Field>
            <Field label="Altura (cm)"><Input value={f.h} onChange={set("h")} inputMode="numeric" /></Field>
            <Field label="Documento"><Select value={f.type} onChange={set("type")}><option value="nfe">NF-e</option><option value="dc">Declaração de conteúdo</option><option value="dce">DC-e</option><option value="cte">CT-e (subcontratação ou redespacho)</option></Select></Field>
            {f.type !== "dce" && <Field label="Número do documento"><Input value={f.nfNumber} onChange={set("nfNumber")} /></Field>}
            {fiscal && <Field label="Série"><Input value={f.nfSeries} onChange={set("nfSeries")} /></Field>}
            {f.type !== "dc" && <Field label="Chave (44 dígitos)"><Input value={f.nfKey} onChange={set("nfKey")} inputMode="numeric" aria-invalid={f.nfKey !== "" && !key(f.nfKey)} /></Field>}
            {f.type === "cte" && <Field label="Chave do CT-e"><Input value={f.cteKey} onChange={set("cteKey")} inputMode="numeric" /></Field>}
            <Field label="Emissão"><Input type="datetime-local" value={f.nfDate} onChange={set("nfDate")} /></Field>
            {fiscal && <Field label="CNPJ do emitente" {...emitNote}><Input value={f.nfTax} onChange={set("nfTax")} inputMode="numeric" aria-busy={emit.status === "loading"} /></Field>}
            {f.type === "dce" && <Field label="NCM (para emitir DC-e)"><Input value={f.ncm} onChange={set("ncm")} inputMode="numeric" maxLength={8} /></Field>}
          </div>
          {f.type === "dce" && <Button type="button" kind="secondary" disabled={act.busy || !/^\d{8}$/.test(f.ncm)} onClick={() => act.run(async () => { const r = await api.applyDce(id, f.ncm); setF((v) => ({ ...v, nfKey: r.accessKey })); return r; }, "DC-e emitida.")}>Emitir DC-e pela J&T</Button>}
          <Button type="submit" disabled={act.busy || !valid}>Gerar etiqueta na transportadora</Button>
        </form>
        <form onSubmit={(e) => { e.preventDefault(); act.run(async () => { await api.setTracking(id, code); onDone(); }, "Rastreio salvo."); }} style={{ marginTop: "var(--space-3)", display: "flex", gap: "var(--space-2)", alignItems: "end" }}>
          <Field label="…ou informe o código de rastreio manualmente"><Input value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <Button type="submit" kind="secondary" disabled={act.busy || code.length < 4}>Salvar código</Button>
        </form>
      </div>}
    </div>
  );
}
export type { OrderDetail };
