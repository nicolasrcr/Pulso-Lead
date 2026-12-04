// Empacota a API em um único arquivo para a Edge Function `api` do Supabase.
import { build } from "../apps/api/node_modules/esbuild/lib/main.js";

await build({
  entryPoints: ["apps/api/src/supabase.ts"],
  outfile: "supabase/functions/api/index.js",
  bundle: true, platform: "node", format: "esm", target: "es2022",
  external: ["pg-native"],
  // O Edge Runtime (Deno) não expõe Buffer/process/setImmediate como globais em código empacotado; pg/postgres-bytea
  // usam Buffer no carregamento do módulo e derrubam a função com "Buffer is not defined".
  banner: {
    js: [
      'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
      'import { Buffer as __Buffer } from "node:buffer"; import __process from "node:process";',
      'import { setImmediate as __setImmediate, clearImmediate as __clearImmediate } from "node:timers";',
      'globalThis.Buffer ??= __Buffer; globalThis.process ??= __process; globalThis.global ??= globalThis;',
      'globalThis.setImmediate ??= __setImmediate; globalThis.clearImmediate ??= __clearImmediate;',
    ].join("\n"),
  },
  logLevel: "warning",
});
