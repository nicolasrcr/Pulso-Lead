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
    <main style={{ maxWidth: 360, margin: "10vh auto", padding: "var(--space-6)" }}>
      <h1>Pulso-Lead</h1>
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
        <Button type="submit" disabled={busy}>{mode === "login" ? "Entrar" : "Criar conta"}</Button>{" "}
        <Button type="button" kind="secondary" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(null); }}>{mode === "login" ? "Criar conta" : "Já tenho conta"}</Button>
      </form>
    </main>
  );
}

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
