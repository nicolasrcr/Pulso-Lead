// Tokens da marca (BLUEPRINT D14): índigo preservado, com par claro/escuro.
// Paleta final ainda a validar no Coolors (https://coolors.co/); trocar valores aqui não muda a API.
export const tokens = {
  color: {
    brand: "#4338CA", onBrand: "#FFFFFF", link: "#4338CA", surface: "#FFFFFF", background: "#F4F7FA",
    text: "#0F172A", muted: "#4B5563", border: "#DCE4ED", control: "#7C8494",
    success: "#047857", warning: "#B45309", danger: "#B91C1C", onDanger: "#FFFFFF",
  },
  font: { sans: "'Inter Variable', Inter, system-ui, sans-serif" },
  radius: { sm: "6px", md: "10px", lg: "16px" },
  space: { 1: "4px", 2: "8px", 3: "12px", 4: "16px", 5: "20px", 6: "24px" },
} as const;

export const darkColors: Record<keyof typeof tokens.color, string> = {
  brand: "#4F46E5", onBrand: "#FFFFFF", link: "#A5B4FC", surface: "#111C2E", background: "#0B1220",
  text: "#F3F4F6", muted: "#A7AFBD", border: "#26364C", control: "#6B7385",
  success: "#34D399", warning: "#FBBF24", danger: "#F87171", onDanger: "#0F172A",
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
