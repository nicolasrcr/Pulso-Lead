import { cloneElement, isValidElement, useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { errorText } from "./errors";
import { nextSort, pageSlice, sortRows, type SortState } from "./table-model";

export const box: CSSProperties = { background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", padding: "var(--space-4)" };
export function Button({ kind = "primary", className, busy, disabled, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "secondary" | "danger"; busy?: boolean }) {
  return <button {...props} disabled={disabled || busy} aria-busy={busy || undefined} className={className ? `ui-button ${className}` : "ui-button"} data-kind={kind} />;
}
/** Rótulo + campo. `error` e `hint` ficam ligados ao campo por aria-describedby; `error` marca aria-invalid. */
export function Field({ label, children, error, hint }: { label: string; children: ReactNode; error?: string | null; hint?: string }) {
  const id = useId();
  const noteId = error || hint ? `${id}-nota` : undefined;
  const control = noteId && isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, { "aria-describedby": noteId, ...(error ? { "aria-invalid": true } : {}) })
    : children;
  return (
    <label className="ui-field"><span>{label}</span>{control}
      {error ? <small id={noteId} role="alert" className="ui-field-note" data-kind="error">{error}</small>
        : hint ? <small id={noteId} className="ui-field-note">{hint}</small> : null}
    </label>
  );
}
export const inputStyle: CSSProperties = { display: "block", width: "100%", padding: "var(--space-2)", border: "1px solid var(--color-control)", borderRadius: "var(--radius-sm)", font: "inherit", boxSizing: "border-box" };
export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} style={{ ...inputStyle, ...p.style }} />;
export const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} style={{ ...inputStyle, ...p.style }} />;

/** Campo de senha com botão de olho para mostrar/ocultar o que foi digitado. Repassa aria-* do Field ao <input>. */
export function PasswordInput(p: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [show, setShow] = useState(false);
  return (
    <span style={{ position: "relative", display: "block" }}>
      <input {...p} type={show ? "text" : "password"} spellCheck={false} autoCapitalize="off"
        style={{ ...inputStyle, paddingRight: "calc(var(--space-2) * 2 + 24px)", ...p.style }} />
      <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Ocultar senha" : "Mostrar senha"} aria-pressed={show}
        title={show ? "Ocultar senha" : "Mostrar senha"}
        style={{ position: "absolute", top: "50%", right: "var(--space-1, 4px)", transform: "translateY(-50%)", display: "grid", placeItems: "center",
          width: 32, height: 32, padding: 0, border: 0, borderRadius: "var(--radius-sm)", background: "transparent", color: "var(--color-muted)", cursor: "pointer" }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
          {show && <line x1="3" y1="3" x2="21" y2="21" />}
        </svg>
      </button>
    </span>
  );
}

export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="ui-card">
      {(title || actions) && <div className="ui-card-header">
        {title && <h2>{title}</h2>}{actions && <div className="ui-card-actions">{actions}</div>}</div>}
      {children}
    </section>
  );
}
export function Notice({ kind = "info", children }: { kind?: "info" | "error" | "ok"; children: ReactNode }) {
  const color = kind === "error" ? "var(--color-danger)" : kind === "ok" ? "var(--color-success)" : "var(--color-muted)";
  return <p role={kind === "error" ? "alert" : "status"} style={{ color, margin: "var(--space-2) 0" }}>{children}</p>;
}
export function Badge({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "ok" | "warn" | "bad" }) {
  return <span className="ui-badge" data-tone={tone}>{children}</span>;
}
type TableCol<T> = { head: string; cell: (r: T) => ReactNode; align?: "right"; sort?: (a: T, b: T) => number };
/** Comparadores prontos para `sort`. Valores ausentes (null/undefined) vão para o fim em ordem ascendente. */
export const byText = <T,>(f: (r: T) => string | null | undefined) => (a: T, b: T) => (f(a) ?? "").localeCompare(f(b) ?? "", "pt-BR", { numeric: true, sensitivity: "base" });
export const byNum = <T,>(f: (r: T) => number | null | undefined) => (a: T, b: T) => (f(a) ?? Infinity) - (f(b) ?? Infinity);

/** Tabela com os quatro estados: carregando (esqueleto), erro (com retry), vazio (com ação) e dados. Ordenação e paginação são opt-in. */
export function Table<T>({ rows, cols, empty = "Nada por aqui ainda.", emptyAction, rowKey, loading, error, onRetry, pageSize }: {
  rows: T[]; cols: TableCol<T>[]; empty?: string; emptyAction?: ReactNode; rowKey: (r: T) => string;
  loading?: boolean; error?: string | null; onRetry?: () => void; pageSize?: number;
}) {
  const [sort, setSort] = useState<SortState>({ col: null, dir: "asc" });
  const [page, setPage] = useState(0);
  if (error && !rows.length) return (
    <div>
      <Notice kind="error">{error}</Notice>
      {onRetry && <Button kind="secondary" onClick={onRetry}>Tentar de novo</Button>}
    </div>
  );
  const head = (c: TableCol<T>) => {
    const active = sort.col === c.head;
    return (
      <th key={c.head} scope="col" data-align={c.align} aria-sort={c.sort ? (active ? (sort.dir === "asc" ? "ascending" : "descending") : "none") : undefined}>
        {c.sort
          ? <button type="button" className="ui-sort" onClick={() => { setSort(nextSort(sort, c.head)); setPage(0); }}>{c.head}<span aria-hidden="true">{active ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}</span></button>
          : c.head}
      </th>
    );
  };
  if (loading && !rows.length) return (
    <div className="ui-table-scroll" aria-busy="true">
      <table className="ui-table">
        <thead><tr>{cols.map((c) => <th key={c.head} scope="col" data-align={c.align}>{c.head}</th>)}</tr></thead>
        <tbody>{[0, 1, 2].map((i) => <tr key={i}>{cols.map((c) => <td key={c.head}><span className="ui-skeleton" /></td>)}</tr>)}</tbody>
      </table>
    </div>
  );
  if (!rows.length) return <div><Notice>{empty}</Notice>{emptyAction}</div>;
  const sorted = sortRows(rows, cols.find((c) => c.head === sort.col)?.sort ?? null, sort.dir);
  const pg = pageSlice(sorted, page, pageSize);
  return (
    <div>
      <div className="ui-table-scroll">
        <table className="ui-table">
          <thead><tr>{cols.map(head)}</tr></thead>
          <tbody>{pg.items.map((r) => <tr key={rowKey(r)}>{cols.map((c) => <td key={c.head} data-align={c.align}>{c.cell(r)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {pageSize && pg.pages > 1 && (
        <nav className="ui-pager" aria-label="Paginação da tabela">
          <span role="status">{`${pg.from} a ${pg.to} de ${pg.total}`}</span>
          <Button kind="secondary" disabled={pg.page === 0} onClick={() => setPage(pg.page - 1)}>Anterior</Button>
          <Button kind="secondary" disabled={pg.page >= pg.pages - 1} onClick={() => setPage(pg.page + 1)}>Próxima</Button>
        </nav>
      )}
    </div>
  );
}

/** Carrega dados e expõe reload. Descarta respostas de chamadas antigas (troca de projeto/rápido clicar). */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(() => {
    const my = ++seq.current;
    setLoading(true);
    fn().then((d) => { if (my === seq.current) { setData(d); setError(null); } })
      .catch((e) => { if (my === seq.current) setError(errorText(e)); })
      .finally(() => { if (my === seq.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload };
}

/** Executa uma ação com estado de "ocupado" e mensagem de erro/sucesso padronizados. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const run = async <R,>(fn: () => Promise<R>, okText?: string): Promise<R | undefined> => {
    setBusy(true); setMsg(null);
    try { const r = await fn(); if (okText) setMsg({ kind: "ok", text: okText }); return r; }
    catch (e) { setMsg({ kind: "error", text: errorText(e) }); return undefined; }
    finally { setBusy(false); }
  };
  return { busy, msg, run, clear: () => setMsg(null) };
}
export const ActionMsg = ({ msg }: { msg: { kind: "ok" | "error"; text: string } | null }) => (msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null);

/** Segredo exibido uma única vez (conector, webhook). */
export function SecretOnce({ label, value, onClose }: { label: string; value: string; onClose: () => void }) {
  return (
    <div role="alert" style={{ ...box, borderColor: "var(--color-warning)", marginBottom: "var(--space-3)" }}>
      <strong>{label}</strong>: copie agora, não será mostrado de novo.
      <pre style={{ userSelect: "all", whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{value}</pre>
      <Button kind="secondary" onClick={onClose}>Já copiei</Button>
    </div>
  );
}

export function saveTextFile(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "-");
export const humanize = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
