import type { ReactNode } from "react";
import type { PageKey } from "./nav";

/** Ícones de traço do menu lateral (24×24, cor herdada de currentColor). Desenho próprio, sem dependência. */
const P: Record<PageKey, ReactNode> = {
  painel: <><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h5v-6h4v6h5V9.5" /></>,
  pedidos: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
  leads: <><circle cx="10" cy="8" r="4" /><path d="M3 21c0-3.9 3.1-7 7-7 1.5 0 2.9.5 4 1.3" /><path d="M18 14v6M15 17h6" /></>,
  frustracoes: <><circle cx="12" cy="12" r="9" /><path d="M8.5 16.5c.9-1.3 2.1-2 3.5-2s2.6.7 3.5 2" /><path d="M9 9.5h.01M15 9.5h.01" strokeWidth={2.6} /></>,
  devolucoes: <><path d="M3 7h11v9H3z" /><path d="M14 10h4l3 3v3h-7" /><circle cx="7" cy="18" r="1.8" /><circle cx="17" cy="18" r="1.8" /><path d="M9 4 6 7l3 3" /></>,
  tags: <><path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9z" /><circle cx="7.5" cy="7.5" r="1.5" /></>,
  catalogo: <><path d="M12 3 3 7.5v9L12 21l9-4.5v-9L12 3z" /><path d="M3 7.5 12 12l9-4.5M12 12v9" /></>,
  estoque: <><path d="M4 21V9l8-5 8 5v12" /><path d="M8 21v-8h8v8M8 17h8" /></>,
  afiliados: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5" /><circle cx="17" cy="9" r="2.5" /><path d="M17 13.5c2.5 0 4.5 2 4.5 4.5" /></>,
  integracoes: <><circle cx="9" cy="20" r="1.5" /><circle cx="18" cy="20" r="1.5" /><path d="M2 3h3l2.4 11.2a2 2 0 0 0 2 1.6h8.1a2 2 0 0 0 2-1.5L21 7H6" /></>,
  transportadora: <><path d="M2 6h12v10H2z" /><path d="M14 9h4.5L22 12.5V16h-8" /><circle cx="6" cy="18" r="2" /><circle cx="18" cy="18" r="2" /></>,
  webhooks: <><circle cx="12" cy="5.5" r="2.5" /><circle cx="5" cy="18" r="2.5" /><circle cx="19" cy="18" r="2.5" /><path d="M10.8 7.7 6.2 15.8M13.2 7.7l4.6 8.1M7.5 18h9" /></>,
  equipe: <><circle cx="12" cy="7" r="3.5" /><path d="M5 21c0-3.9 3.1-7 7-7s7 3.1 7 7" /><path d="M4 10.5a2.5 2.5 0 1 1 1-4.8M20 10.5a2.5 2.5 0 1 0-1-4.8" /></>,
  importar: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 17v3h16v-3" /></>,
  exportar: <><path d="M12 15V3M7 8l5-5 5 5" /><path d="M4 17v3h16v-3" /></>,
  avisos: <><path d="M3 10v4l3 .5V9.5L3 10z" /><path d="M6 9.5 18 5v14L6 14.5" /><path d="M8 15l1.5 5h3L11 15.6" /><path d="M21 10.5v3" /></>,
  backoffice: <><path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3z" /><path d="m9 12 2 2 4-4" /></>,
};

export function NavIcon({ page }: { page: PageKey }) {
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {P[page]}
    </svg>
  );
}
