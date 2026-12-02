# Taste Skill: pre-flight do Pulso-Lead

Auditoria estática (leitura de código). Não rodei o app, o Lighthouse nem testei em 4 larguras.

## Design Read
- Negócio: SaaS B2B multi-tenant de operação de pedidos pós-pagos com afiliados.
- Público: operadores, gestores e afiliados, uso diário e denso.
- Escopo: a skill exclui dashboards, tabelas e painéis admin. Isso cobre `apps/web` quase inteiro, então ele fica só com os itens transversais (texto, tokens, tema, movimento).
- Dials sugeridos para este produto: variância 3, movimento 2, densidade 7.
- Superfície mais próxima do escopo da skill: a página pública de rastreio (`apps/tracking/src/worker.js`).

## Resultado

| Item do pre-flight | Resultado |
|---|---|
| Zero travessão em texto visível | FALHA (17 ocorrências, lista abaixo) |
| Eyebrows dentro do limite | OK (não há eyebrows) |
| Hero | Não se aplica (não há landing) |
| Uma cor de destaque | OK (índigo `#4338CA` em `packages/ui`) |
| Um sistema de design, um tema | OK (tokens próprios, só tema claro) |
| Cores fixas nas telas | OK (nenhum hex em `apps/web/src`) |
| Tema claro e escuro | NÃO ATENDE (não existe tema escuro) |
| `prefers-reduced-motion` | OK por omissão (não há animação) |
| Lighthouse (LCP, INP, CLS) | NÃO TESTADO |
| 1440, 1024, 768 e 390 px | NÃO TESTADO |

## 1. Travessões em texto visível (regra nº 1)
Placeholders de célula vazia, "—" (12):
- `apps/web/src/ui.tsx:98` (`fmtDate`, usado em várias tabelas)
- `apps/web/src/pages/Backoffice.tsx:27` (2)
- `apps/web/src/pages/Pedidos.tsx:32, 33, 89, 103`
- `apps/web/src/pages/Webhooks.tsx:43`
- `apps/web/src/pages/Catalogo.tsx:24`
- `apps/web/src/pages/Estoque.tsx:35`
- `apps/web/src/pages/Transportadora.tsx:20`

Títulos e textos (5):
- `Backoffice.tsx:31`: `Gerir — {nome}`
- `Estoque.tsx:25`: `Extrato — {nome}`
- `Transportadora.tsx:33`: `Remetente — nome`
- `ui.tsx:85`: `{label} — copie agora, não será mostrado de novo.`
- `apps/tracking/src/worker.js:16`: `<title>Rastreio — {marca}</title>` (página pública)

Sugestão de troca, sem mudar significado: célula vazia com "Sem dado" ou ponto médio "·"; títulos com dois-pontos ("Gerir: Nome"); frase com vírgula ou ponto.
O "−" (sinal de menos, U+2212) em `Estoque.tsx:27` não é travessão e pode ficar.

## 2. Tema escuro
Só existe tema claro (`packages/ui/src/index.ts`). A regra exige claro e escuro só para páginas voltadas ao consumidor. Para o painel é recomendação, não bloqueio. A página pública de rastreio é voltada ao consumidor final e também só tem tema claro.

## 3. Página pública de rastreio (maior risco visual)
- Fonte `system-ui` e cores fixas no CSS inline (`#f6f7f9`, `#14181f`, `#5b6472`), fora dos tokens de `packages/ui`. O CLAUDE.md pede tokens, nunca valores fixos.
- Sem `prefers-color-scheme`, então não há modo escuro.
- Cor de destaque vem de `BRAND_COLOR` (ok, uma só).
- Contraste: o badge usa texto branco sobre `BRAND_COLOR` arbitrária, e `safeColor` valida formato, não contraste. Vale checar com `contrastRatio`, que já existe em `packages/ui`.

## 4. Outros pontos
- Estado de carregamento é texto solto ("Carregando…"), sem skeleton, o que pode causar salto de layout (CLS).
- `App.tsx:81` usa `minHeight: "100vh"`. A regra pede `100dvh` em alturas totais (no celular, `100vh` corta sob a barra do navegador).
- Fonte `Inter` está nos tokens, mas não vi `@font-face` nem arquivo de fonte no projeto. Se vier de CDN, hospede localmente (também ajuda a performance).
- Não há Tailwind, Motion nem Next: a stack é Vite + React com estilos inline e tokens como variáveis CSS. A skill assume outra stack, então não recomendo migrar só por isso.

## Próximos passos (ordem sugerida)
1. Trocar os 17 travessões (baixo risco, mecânico).
2. Trocar `100vh` por `100dvh` e mover as cores da página de rastreio para tokens.
3. Medir com Lighthouse e nas 4 larguras antes de decidir sobre tema escuro e skeleton.
