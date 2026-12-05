// Tokens da marca — paleta "Enterprise Logistics & Technology" definida pelo cliente em 05/12/2026:
// azul-marinho #0F172A (menu e identidade), esmeralda #059669 (ações), turquesa #14B8A6 (destaques),
// cinza claro #F1F5F9 (fundo), branco (cards), cinza escuro #334155 (texto secundário), cinza borda #E2E8F0.
// Proporção 60% neutros / 30% marinho / 10% esmeralda. Onde a cor do cliente não passa em WCAG AA como texto/botão,
// usamos o tom imediatamente mais escuro da mesma família (brand #047857 em vez de #059669; anotado ao lado).
export const tokens = {
  color: {
    brand: "#047857", /* esmeralda AA (#059669 dá 3,8:1 com branco) */ onBrand: "#FFFFFF", link: "#047857",
    accent: "#14B8A6", emerald: "#059669",
    surface: "#FFFFFF", background: "#F1F5F9",
    text: "#0F172A", muted: "#334155", border: "#E2E8F0", control: "#64748B",
    success: "#15803D", warning: "#B45309", danger: "#B91C1C", onDanger: "#FFFFFF",
    sidebar: "#0F172A", onSidebar: "#E2E8F0", sidebarMuted: "#94A3B8", sidebarActive: "#047857",
  },
  font: { sans: "'Inter Variable', Inter, system-ui, sans-serif" },
  radius: { sm: "6px", md: "10px", lg: "16px" },
  space: { 1: "4px", 2: "8px", 3: "12px", 4: "16px", 5: "20px", 6: "24px" },
} as const;

export const darkColors: Record<keyof typeof tokens.color, string> = {
  brand: "#047857", onBrand: "#FFFFFF", link: "#5EEAD4",
  accent: "#2DD4BF", emerald: "#10B981",
  surface: "#111C2E", background: "#0B1220",
  text: "#F1F5F9", muted: "#A7B3C5", border: "#26364C", control: "#6B7A90",
  success: "#4ADE80", warning: "#FBBF24", danger: "#F87171", onDanger: "#0F172A",
  sidebar: "#0A0F1E", onSidebar: "#E2E8F0", sidebarMuted: "#94A3B8", sidebarActive: "#047857",
};

export function toCssVariables(t: typeof tokens): string {
  const lines: string[] = [];
  for (const [group, values] of Object.entries(t)) {
    for (const [k, v] of Object.entries(values)) lines.push(`  --${group}-${k}: ${v};`);
  }
  const dark = Object.entries(darkColors).map(([k, v]) => `    --color-${k}: ${v};`);
  return `:root {\n  color-scheme: light dark;\n${lines.join("\n")}\n}\n@media (prefers-color-scheme: dark) {\n  :root {\n${dark.join("\n")}\n  }\n}`;
}

/** Cor de texto (preto ou branco) com maior contraste sobre um fundo hex de 3 ou 6 dígitos. */
export function readableOn(bg: string): "#000000" | "#FFFFFF" {
  const h = bg.length === 4 ? `#${[...bg.slice(1)].map((c) => c + c).join("")}` : bg;
  return contrastRatio(h, "#000000") >= contrastRatio(h, "#FFFFFF") ? "#000000" : "#FFFFFF";
}

export const baseCss = `
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; background: var(--color-background); color: var(--color-text); font-family: var(--font-sans); line-height: 1.5; }
button, input, select, textarea { font: inherit; }
button, input, select { min-height: 36px; }
input, select, textarea { background: var(--color-surface); color: var(--color-text); border: 1px solid var(--color-control); border-radius: var(--radius-sm); }
:focus-visible { outline: 2px solid var(--color-link); outline-offset: 2px; }
.shell { display: flex; min-height: 100dvh; }
.side { width: 232px; flex-shrink: 0; padding: var(--space-4); border-right: 1px solid var(--color-border); background: var(--color-surface); }
.side-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-3); }
.side-head h2 { margin: 0; font-size: 1.16rem; letter-spacing: -.04em; }
.menu-toggle { display: none; }
.content { flex: 1; min-width: 0; padding: clamp(16px, 3vw, 40px); }
@media (max-width: 767px) {
  .shell { flex-direction: column; }
  .side { width: 100%; border-right: 0; border-bottom: 1px solid var(--color-border); }
  .side-head { margin-bottom: 0; }
  .menu-toggle { display: inline-block; }
  .side-body { display: none; padding-top: var(--space-3); }
  .side-body.open { display: block; }
  .content { padding: var(--space-3); }
  button, input, select { min-height: 44px; }
}
`;

function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
export * from "./jt-logo";
