import {darkColors,tokens} from "@pulso/ui";
import { lazy, Suspense, useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { createApiClient, type ApiClient, type Me } from "./api";
import { errorText } from "./errors";
import { visiblePages, type PageKey } from "./nav";
import { Button, Field, Input, Notice } from "./ui";
import { Painel } from "./pages/Painel";
import type { PageProps } from "./pages/types";

const store = {
  get: () => sessionStorage.getItem("pulso.token"),
  set: (v: string | null) => (v ? sessionStorage.setItem("pulso.token", v) : sessionStorage.removeItem("pulso.token")),
};

export function App({ client }: { client?: ApiClient } = {}) {
  const [authed, setAuthed] = useState(!!store.get());
  const api = useMemo(() => client ?? createApiClient({ baseUrl: import.meta.env.VITE_API_URL ?? "", store, onUnauthorized: () => setAuthed(false) }), [client]);
  return authed ? <Shell api={api} onLogout={() => setAuthed(false)} /> : <Login api={api} onDone={() => setAuthed(true)} />;
}

export function Login({ api, onDone }: { api: ApiClient; onDone: () => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [f, setF] = useState({ email: "", name: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <main className="pulso-landing" id="inicio">
      <style>{landingCss}</style>
      <header className="landing-header">
        <a className="landing-brand" href="#inicio">Pulso-Lead</a>
        <a href="#previa-operacional">Conheça o sistema</a>
      </header>
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="landing-copy">
          <p className="landing-eyebrow">Gestão de vendas com pagamento na entrega</p>
          <h1 id="landing-title">Do pedido ao recebimento, tudo à vista.</h1>
          <p>Acompanhe pedidos no Kanban, organize seus afiliados e veja o que precisa de atenção nas entregas e cobranças.</p>
        </div>
        <section className="landing-auth" id="acesso" aria-labelledby="landing-auth-title">
          <h2 id="landing-auth-title">{mode === "login" ? "Acesse sua operação" : "Crie sua conta"}</h2>
          <form onSubmit={async (e) => {
            e.preventDefault(); setError(null); setBusy(true);
            try { if (mode === "register") await api.register(f.email, f.name, f.password); await api.login(f.email, f.password); onDone(); }
            catch (err) { setError(mode === "login" ? "E-mail ou senha inválidos." : errorText(err)); }
            finally { setBusy(false); }
          }}>
            <Field label="E-mail"><Input type="email" value={f.email} onChange={set("email")} required autoComplete="username" /></Field>
            {mode === "register" && <Field label="Nome"><Input value={f.name} onChange={set("name")} required /></Field>}
            <Field label="Senha"><Input type="password" value={f.password} onChange={set("password")} required minLength={mode === "register" ? 8 : undefined} autoComplete={mode === "login" ? "current-password" : "new-password"} /></Field>
            {error && <p role="alert" style={{ color: "var(--color-danger)" }}>{error}</p>}
            <div className="landing-auth-actions">
              <Button type="submit" disabled={busy}>{mode === "login" ? "Entrar" : "Criar conta"}</Button>{" "}
              <Button type="button" kind="secondary" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(null); }}>{mode === "login" ? "Criar conta" : "Já tenho conta"}</Button>
            </div>
          </form>
        </section>
      </section>
      <section className="landing-preview" id="previa-operacional" aria-labelledby="landing-preview-title">
        <header>
          <h2 id="landing-preview-title">Quadro de pedidos</h2>
          <small>Prévia do Kanban · dados ilustrativos</small>
        </header>
        <div className="landing-board">
          <article className="landing-column">
            <h3>Novos pedidos</h3>
            <div className="landing-order"><strong>Pedido #1042</strong><small>Aguardando expedição</small></div>
          </article>
          <article className="landing-column">
            <h3>Em transporte</h3>
            <div className="landing-order"><strong>Pedido #1038</strong><small>Rastreio em andamento</small></div>
          </article>
          <article className="landing-column">
            <h3>Entregues</h3>
            <div className="landing-order"><strong>Pedido #1025</strong><small>Pagamento a acompanhar</small></div>
          </article>
        </div>
      </section>
      <section className="landing-features" aria-label="Recursos do Pulso-Lead">
        <article><h3>Afiliados e comissões</h3><p>Acompanhe vendas e comissões por afiliado.</p></article>
        <article><h3>Entregas e devoluções</h3><p>Consulte o rastreio e acompanhe ocorrências dos pedidos.</p></article>
        <article><h3>Cobranças</h3><p>Identifique no Kanban os pedidos que exigem acompanhamento.</p></article>
      </section>
    </main>
  );
}

const landingCss = `
.pulso-landing{--landing-accent:var(--color-primary,#4f46e5);color:var(--color-text,#172038);background:var(--color-bg,#f6f7fb);min-height:100vh}
.pulso-landing *{box-sizing:border-box}
.pulso-landing a{color:inherit}
.landing-header,.landing-hero,.landing-preview,.landing-features{width:min(1160px,calc(100% - 40px));margin-inline:auto}
.landing-header{display:flex;justify-content:space-between;align-items:center;gap:16px;padding-block:22px}
.landing-brand{font-weight:800;letter-spacing:-.04em;font-size:1.3rem;text-decoration:none}
.landing-header a:last-child{font-size:.9rem;text-underline-offset:4px}
.landing-hero{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(300px,.85fr);gap:clamp(24px,7vw,94px);align-items:center;padding-block:clamp(22px,5vw,68px)}
.landing-eyebrow{color:var(--landing-accent);font-size:.84rem;font-weight:750}
.landing-copy h1{font-size:clamp(2.5rem,5.7vw,5rem);line-height:1.02;letter-spacing:-.065em;margin:12px 0 20px;max-width:12ch}
.landing-copy>p:last-child{font-size:clamp(1rem,1.5vw,1.15rem);line-height:1.65;max-width:49ch;margin-bottom:0}
.landing-auth,.landing-preview,.landing-features article{border:1px solid var(--color-border,#d9deeb);background:var(--color-surface,#fff);border-radius:18px}
.landing-auth{padding:clamp(18px,3vw,34px);box-shadow:0 18px 48px #15203a12;scroll-margin-top:16px}
.landing-auth h2{margin:0 0 18px;font-size:1.35rem}
.landing-auth form{display:grid;gap:12px}
.landing-auth input{width:100%}
.landing-auth-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:4px}
.landing-preview{padding:clamp(14px,3vw,30px);margin-block:18px 24px}
.landing-preview header{display:flex;justify-content:space-between;gap:12px;align-items:baseline;flex-wrap:wrap;margin-bottom:16px}
.landing-preview h2,.landing-features h3{margin:0}
.landing-preview small{font-size:.82rem}
.landing-board,.landing-features{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.landing-column{border-radius:12px;background:var(--color-bg,#f6f7fb);padding:12px}
.landing-column h3{font-size:.87rem;margin:0 0 10px}
.landing-order{display:grid;gap:6px;border-radius:8px;padding:12px;background:var(--color-surface,#fff);border:1px solid var(--color-border,#d9deeb);border-inline-start:4px solid var(--landing-accent)}
.landing-order strong{font-size:.95rem}
.landing-features{padding-bottom:48px}
.landing-features article{padding:18px}
.landing-features h3{font-size:1rem}
.landing-features p{margin:8px 0 0;line-height:1.5;font-size:.9rem}
@media(max-width:730px){.landing-hero,.landing-features{grid-template-columns:1fr}}
@media(max-width:490px){.landing-board{grid-template-columns:1fr}.landing-header,.landing-hero,.landing-preview,.landing-features{width:calc(100% - 28px)}}
`;

// Páginas carregadas sob demanda: o bundle inicial traz só login, shell e painel.
const page = <K extends string>(load: () => Promise<Record<K, ComponentType<PageProps>>>, name: K) => lazy(async () => ({ default: (await load())[name] }));
const Pedidos = page(() => import("./pages/Pedidos"), "Pedidos");
const Avisos=page(()=>import("./pages/Avisos"),"Avisos");
const Frustracoes=lazy(async()=>({default:(await import("./pages/Pedidos")).Frustracoes}));
const Devolucoes=lazy(async()=>({default:(await import("./pages/Pedidos")).Devolucoes}));
const Catalogo = page(() => import("./pages/Catalogo"), "Catalogo");
const Estoque = page(() => import("./pages/Estoque"), "Estoque");
const Afiliados = page(() => import("./pages/Afiliados"), "Afiliados");
const Vendas = page(() => import("./pages/Vendas"), "Vendas");
const Transportadora = page(() => import("./pages/Transportadora"), "Transportadora");
const Webhooks = page(() => import("./pages/Webhooks"), "Webhooks");
const Equipe = page(() => import("./pages/Equipe"), "Equipe");
const Importar = page(() => import("./pages/Importar"), "Importar");
const Exportar = page(() => import("./pages/Exportar"), "Exportar");
const Backoffice = page(() => import("./pages/Backoffice"), "Backoffice");

const PAGES: Record<PageKey, (p: PageProps) => ReactNode> = {
  painel: (p) => <Painel api={p.api} projectId={p.projectId} caps={p.caps} />, pedidos: Pedidos, avisos:Avisos,frustracoes:Frustracoes,devolucoes:Devolucoes, catalogo: Catalogo, estoque: Estoque, afiliados: Afiliados,
  integracoes: Vendas, transportadora: Transportadora, webhooks: Webhooks, equipe: Equipe, importar: Importar, exportar: Exportar, backoffice: Backoffice,
};

export function Shell({ api, onLogout }: { api: ApiClient; onLogout: () => void }) {
  const [menu,setMenu]=useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string>("");
  const [page, setPage] = useState<PageKey>((location.hash.slice(1) as PageKey) || "pedidos");
  useEffect(() => {
    api.me().then((m) => { setMe(m); const remembered=sessionStorage.getItem("pulso.project"); const first = m.projects.find(p=>p.id===remembered)?.id??m.projects[0]?.id; if (first) { setProjectId(first); api.selectProject(first); } }).catch((e) => setError(errorText(e)));
  }, [api]);
  useEffect(()=>{const reload=()=>{api.me().then(m=>setMe(previous=>previous?{...previous,projects:previous.projects.map(p=>m.projects.find(item=>item.id===p.id)??p)}:m)).catch(e=>setError(errorText(e)));}; window.addEventListener("pulso:project-settings",reload);return ()=>window.removeEventListener("pulso:project-settings",reload);},[api]);
  const [theme,setTheme]=useState(()=>localStorage.getItem("pulso.theme")??"system");
  useEffect(()=>{
    const root=document.documentElement;
    for(const [key,value] of Object.entries(theme==="dark"?darkColors:tokens.color)){
      if(theme==="system")root.style.removeProperty("--color-"+key);
      else root.style.setProperty("--color-"+key,value);
    }
    root.style.colorScheme=theme==="system"?"light dark":theme;
    localStorage.setItem("pulso.theme",theme);
  },[theme]);
  const [urgent,setUrgent]=useState(0);
  useEffect(()=>{
    let active=true;let generation=0;setUrgent(0);
    const refresh=()=>{const current=++generation;if(projectId) api.urgentNotices().then(r=>{if(active && current===generation)setUrgent(r.count);}).catch(()=>{});};
    refresh();window.addEventListener("pulso:notices",refresh);return ()=>{active=false;window.removeEventListener("pulso:notices",refresh);};
  },[api,projectId]);
  const caps = (projectId && me?.capabilities[projectId]) || [];
  const pages = me ? visiblePages({ capabilities: caps, platformAdmin: me.user.platformAdmin, hasProject: !!projectId }) : [];
  const current = pages.some((p) => p.key === page) ? page : pages[0]?.key;
  const go = (k: PageKey) => { setPage(k); setMenu(false); history.replaceState(null,"",location.pathname+"#"+k); };
  if (error) return <main style={{ padding: "var(--space-6)" }}><Notice kind="error">{error}</Notice><Button onClick={onLogout}>Sair</Button></main>;
  if (!me) return <main style={{ padding: "var(--space-6)" }}>Carregando…</main>;
  const Page = current ? PAGES[current] : null;
  return (
    <div className="shell">
      <nav aria-label="Principal" className="side">
        <div className="side-head">
          <h2>Pulso-Lead</h2>
          <Button type="button" kind="secondary" className="menu-toggle" aria-expanded={menu} aria-controls="menu" onClick={() => setMenu(!menu)}>Menu</Button>
        </div>
        <div id="menu" className={menu ? "side-body open" : "side-body"}>
        {me.projects.length > 0 && <select aria-label="Projeto" value={projectId} onChange={(e) => { history.replaceState(null,"",location.pathname+location.hash); sessionStorage.setItem("pulso.project",e.target.value); setProjectId(e.target.value); api.selectProject(e.target.value); }} style={{ width: "100%", marginBottom: "var(--space-3)",borderInlineStart:"5px solid "+(me.projects.find(p=>p.id===projectId)?.identity?.color??"var(--color-brand)") }}>
          {me.projects.map((p) => <option key={p.id} value={p.id}>{p.identity?.name??p.name}</option>)}</select>}
        {pages.map((p) => <button key={p.key} onClick={() => go(p.key)} aria-current={p.key === current ? "page" : undefined}
          style={{ display: "block", width: "100%", textAlign: "left", border: 0, borderRadius: "var(--radius-sm)", padding: "var(--space-2)", cursor: "pointer", font: "inherit",
            background: p.key === current ? "var(--color-brand)" : "transparent", color: p.key === current ? "var(--color-onBrand)" : "inherit" }}>{p.label}{p.key==="avisos" && urgent>0 && " · "+urgent+" urgente(s)"}</button>)}
        <label>Tema <select value={theme} onChange={e=>setTheme(e.target.value)}><option value="system">Do dispositivo</option><option value="light">Claro</option><option value="dark">Escuro</option></select></label>
        <p style={{ fontSize: 13 }}>{me.user.name}</p>
        <Button kind="secondary" onClick={async () => { await api.logout().catch(() => undefined); onLogout(); }}>Sair</Button>
        </div>
      </nav>
      <main className="content">
        {!projectId && !me.user.platformAdmin && <Notice>Você ainda não tem acesso a nenhum projeto. Aguarde a aprovação do administrador.</Notice>}
        {Page && (projectId || current === "backoffice") ? <Suspense fallback={<p role="status">Carregando…</p>}>{current==="painel"?<Painel key={projectId} api={api} projectId={projectId} caps={caps} onReport={q=>{
          history.replaceState(null,"",location.pathname+"?"+new URLSearchParams(q)+"#pedidos");setPage("pedidos");
        }}/> : <Page key={`${current}:${projectId}`} api={api} me={me} projectId={projectId} caps={caps} />}</Suspense> : null}
      </main>
    </div>
  );
}
