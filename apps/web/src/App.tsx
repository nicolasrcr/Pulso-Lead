import "./landing.css";
import {darkColors,tokens} from "@pulso/ui";
import { lazy, Suspense, useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { createApiClient, type ApiClient, type Me } from "./api";
import { errorText, fieldOfError } from "./errors";
import { visiblePages, type PageKey } from "./nav";
import { normalizeDensity, shouldFocusSearch } from "./shortcuts";
import { Button, Field, Input, Notice, PasswordInput } from "./ui";
import { Painel } from "./pages/Painel";
import { NavIcon } from "./icons";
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
  const [fieldError, setFieldError] = useState<{ field: "email" | "name" | "password"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <main className="pulso-landing" id="inicio">
      <header className="landing-header">
        <a className="landing-brand" href="#inicio"><i aria-hidden="true"><b/><b/><b/></i>Pulso-Lead</a>
        <a className="landing-entry" href="#acesso" onClick={() => { setMode("login"); setError(null); }}>Entrar <span aria-hidden="true">↗</span></a>
      </header>
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="landing-copy">
          <h1 id="landing-title">Pedidos,<br/>entregas e<br/><em>recebimentos.</em></h1>
          <p>Acompanhe cada venda no Kanban, da pré-análise até a confirmação do pagamento.</p>
          <a className="landing-cta" href="#acesso" onClick={() => { setMode("register"); setError(null); }}>Criar minha conta <span aria-hidden="true">→</span></a>
        </div>
        <figure className="landing-preview" id="previa-operacional" aria-labelledby="landing-preview-title">
          <figcaption><strong id="landing-preview-title">Quadro de pedidos</strong><small>Exemplo</small></figcaption>
          <div className="landing-board">
            {[
              { stage: "Pré-análise", id: "1042", name: "Ana Costa", value: "R$ 129,00", status: "Em análise" },
              { stage: "Em transporte", id: "1038", name: "Bruno Lima", value: "R$ 189,00", status: "Em trânsito" },
              { stage: "Entregues", id: "1025", name: "Lia Alves", value: "R$ 149,00", status: "Pago" },
            ].map(order => <section key={order.id} className="landing-column">
              <h2>{order.stage}</h2>
              <div className="landing-order"><small>#{order.id}</small><strong>{order.name}</strong>
                <span>{order.value}</span><small className="landing-status">{order.status}</small></div>
            </section>)}
          </div>
        </figure>
      </section>
      <div className="landing-lower">
        <section className="landing-features" aria-label="Recursos do Pulso-Lead">
          <h2>Para quem vende com afiliados</h2>
          <dl>
            <div><dt>Afiliados</dt><dd>Vendas e comissões por afiliado.</dd></div>
            <div><dt>Logística</dt><dd>Rastreio, entregas e devoluções.</dd></div>
            <div><dt>Cobranças</dt><dd>Pagamentos e pendências por pedido.</dd></div>
          </dl>
        </section>
        <section className="landing-auth" id="acesso" aria-labelledby="landing-auth-title">
          <h2 id="landing-auth-title">{mode === "login" ? "Entrar" : "Crie sua conta"}</h2>
          <form onSubmit={async (e) => {
            e.preventDefault(); setError(null); setFieldError(null); setBusy(true);
            try { if (mode === "register") await api.register(f.email, f.name, f.password); await api.login(f.email, f.password); onDone(); }
            catch (err) {
              const field = mode === "register" ? fieldOfError(err) : null;
              if (field) setFieldError({ field, text: errorText(err) });
              else setError(mode === "login" ? "E-mail ou senha inválidos." : errorText(err));
            }
            finally { setBusy(false); }
          }}>
            <Field label="E-mail" error={fieldError?.field === "email" ? fieldError.text : null}><Input type="email" value={f.email} onChange={set("email")} required autoComplete="username" /></Field>
            {mode === "register" && <Field label="Nome" error={fieldError?.field === "name" ? fieldError.text : null}><Input value={f.name} onChange={set("name")} required /></Field>}
            <Field label="Senha" hint={mode === "register" ? "Mínimo de 10 caracteres." : undefined} error={fieldError?.field === "password" ? fieldError.text : null}><PasswordInput value={f.password} onChange={set("password")} required minLength={mode === "register" ? 10 : undefined} maxLength={200} autoComplete={mode === "login" ? "current-password" : "new-password"} /></Field>
            {error && <p role="alert" style={{ color: "var(--color-danger)" }}>{error}</p>}
            <div className="landing-auth-actions">
              <Button type="submit" busy={busy}>{mode === "login" ? "Entrar" : "Criar conta"}</Button>{" "}
              <Button type="button" kind="secondary" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(null); setFieldError(null); }}>{mode === "login" ? "Criar conta" : "Já tenho conta"}</Button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}

// Páginas carregadas sob demanda: o bundle inicial traz só login, shell e painel.
const page = <K extends string>(load: () => Promise<Record<K, ComponentType<PageProps>>>, name: K) => lazy(async () => ({ default: (await load())[name] }));
const Pedidos = page(() => import("./pages/Pedidos"), "Pedidos");
const Leads = page(() => import("./pages/Leads"), "Leads");
const Avisos=page(()=>import("./pages/Avisos"),"Avisos");
const Frustracoes=lazy(async()=>({default:(await import("./pages/Pedidos")).Frustracoes}));
const Devolucoes=lazy(async()=>({default:(await import("./pages/Pedidos")).Devolucoes}));
const Tags = page(() => import("./pages/Tags"), "Tags");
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
  painel: (p) => <Painel api={p.api} projectId={p.projectId} caps={p.caps} />, pedidos: Pedidos, leads: Leads, avisos:Avisos,frustracoes:Frustracoes,devolucoes:Devolucoes,tags:Tags, catalogo: Catalogo, estoque: Estoque, afiliados: Afiliados,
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
  useEffect(()=>{const reload=()=>{api.me().then(m=>setMe(previous=>previous?{...previous,user:m.user,projects:previous.projects.map(p=>m.projects.find(item=>item.id===p.id)??p)}:m)).catch(e=>setError(errorText(e)));}; window.addEventListener("pulso:project-settings",reload);return ()=>window.removeEventListener("pulso:project-settings",reload);},[api]);
  const [theme,setTheme]=useState(()=>localStorage.getItem("pulso.theme")??"system");
  const [density,setDensity]=useState(()=>normalizeDensity(localStorage.getItem("pulso.density")));
  useEffect(()=>{document.documentElement.dataset.density=density;localStorage.setItem("pulso.density",density);},[density]);
  useEffect(()=>{
    const onKey=(e:KeyboardEvent)=>{
      if(!shouldFocusSearch({key:e.key,ctrlKey:e.ctrlKey,metaKey:e.metaKey,altKey:e.altKey,target:e.target as HTMLElement|null}))return;
      const el=document.querySelector<HTMLElement>("[data-search]");
      if(el){e.preventDefault();el.focus();}
    };
    window.addEventListener("keydown",onKey);return()=>window.removeEventListener("keydown",onKey);
  },[]);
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
          <p className="brand">
            <svg className="brand-mark" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" focusable="false">
              <rect width="32" height="32" rx="8" fill="var(--color-emerald)" />
              <path d="M5 17h6l3-7 4 13 3-6h6" fill="none" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span><strong>Pulso-Lead</strong><small>Logística | Vendas | Automação</small></span>
          </p>
          <Button type="button" kind="secondary" className="menu-toggle" aria-expanded={menu} aria-controls="menu" onClick={() => setMenu(!menu)}>Menu</Button>
        </div>
        <div id="menu" className={menu ? "side-body open" : "side-body"}>
        {me.projects.length > 0 && <select className="project-switch" aria-label="Projeto" value={projectId} onChange={(e) => { history.replaceState(null,"",location.pathname+location.hash); sessionStorage.setItem("pulso.project",e.target.value); setProjectId(e.target.value); api.selectProject(e.target.value); }} style={{ width: "100%", marginBottom: "var(--space-3)",borderInlineStart:"5px solid "+(me.projects.find(p=>p.id===projectId)?.identity?.color??"var(--color-brand)") }}>
          {me.projects.map((p) => <option key={p.id} value={p.id}>{p.identity?.name??p.name}</option>)}</select>}
        <div className="side-links">
          {pages.map((p) => <button key={p.key} type="button" onClick={() => go(p.key)} aria-current={p.key === current ? "page" : undefined}>
            <span className="nav-icon-wrap"><NavIcon page={p.key} />{p.key==="avisos" && urgent>0 && <span className="nav-dot" aria-hidden="true">{urgent}</span>}</span>
            <span className="nav-label">{p.label}{p.key==="avisos" && urgent>0 && <span className="sr-only">{` · ${urgent} urgente(s)`}</span>}</span>
          </button>)}
        </div>
        <div className="side-account">
          <label className="ui-field"><span>Densidade</span><select value={density} onChange={e=>setDensity(normalizeDensity(e.target.value))}><option value="comfortable">Confortável</option><option value="compact">Compacta</option></select></label>
          <label className="ui-field"><span>Tema</span><select value={theme} onChange={e=>setTheme(e.target.value)}><option value="system">Do dispositivo</option><option value="light">Claro</option><option value="dark">Escuro</option></select></label>
          <p>{me.user.name}</p>
          <MyAvatar api={api} current={me.user.avatarUrl ?? ""} />
          <Button kind="secondary" onClick={async () => { await api.logout().catch(() => undefined); onLogout(); }}>Sair</Button>
        </div>
        </div>
      </nav>
      <main className="content">
        {current && <h1 className="sr-only">{pages.find((p) => p.key === current)?.label}</h1>}
        {!projectId && !me.user.platformAdmin && <Notice>Você ainda não tem acesso a nenhum projeto. Aguarde a aprovação do administrador.</Notice>}
        {Page && (projectId || current === "backoffice") ? <Suspense fallback={<p role="status">Carregando…</p>}>{current==="painel"?<Painel key={projectId} api={api} projectId={projectId} caps={caps} onReport={q=>{
          history.replaceState(null,"",location.pathname+"?"+new URLSearchParams(q)+"#pedidos");setPage("pedidos");
        }}/> : <Page key={`${current}:${projectId}`} api={api} me={me} projectId={projectId} caps={caps} />}</Suspense> : null}
      </main>
    </div>
  );
}

/** Foto do usuário: aparece como avatar do vendedor nos cartões do Kanban. */
function MyAvatar({ api, current }: { api: ApiClient; current: string }) {
  const [url, setUrl] = useState(current);
  const [msg, setMsg] = useState<string | null>(null);
  const valid = url === "" || (/^https:\/\/\S+$/.test(url) && url.length <= 500);
  return (
    <details>
      <summary>Minha foto</summary>
      <form onSubmit={async (e) => { e.preventDefault(); setMsg(null);
        try { await api.setMyAvatar(url.trim() || null); window.dispatchEvent(new Event("pulso:project-settings")); setMsg("Foto salva."); }
        catch { setMsg("Não foi possível salvar a foto."); } }}>
        <label className="ui-field"><span>Endereço da imagem (https)</span><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></label>
        <Button kind="secondary" disabled={!valid || url === current}>Salvar foto</Button>
        {msg && <small role="status">{msg}</small>}
      </form>
    </details>
  );
}
