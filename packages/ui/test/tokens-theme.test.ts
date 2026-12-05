import { describe, it, expect } from "vitest";
import { tokens, darkColors, contrastRatio, readableOn, toCssVariables } from "../src/index";

describe("temas", () => {
  for (const [nome, c] of [["claro", tokens.color], ["escuro", darkColors]] as const) {
    it(`contraste AA no tema ${nome}`, () => {
      for (const bg of [c.surface, c.background]) {
        for (const fg of [c.text, c.muted, c.link, c.success, c.warning, c.danger]) expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(c.control, bg)).toBeGreaterThanOrEqual(3);
      }
      expect(contrastRatio(c.onBrand, c.brand)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.onDanger, c.danger)).toBeGreaterThanOrEqual(4.5);
      // Menu lateral escuro: rótulos e item ativo legíveis.
      expect(contrastRatio(c.onSidebar, c.sidebar)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.sidebarMuted, c.sidebar)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio("#FFFFFF", c.sidebarActive)).toBeGreaterThanOrEqual(4.5);
    });
  }
  it("texto legível sobre qualquer cor white-label", () => {
    expect(readableOn("#FFEE00")).toBe("#000000");
    expect(readableOn("#123")).toBe("#FFFFFF");
  });
  it("emite o tema escuro", () => expect(toCssVariables(tokens)).toContain("prefers-color-scheme: dark"));
});
