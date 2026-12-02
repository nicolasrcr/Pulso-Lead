// Empacota a API em um único arquivo para a Edge Function `api` do Supabase.
import { build } from "../apps/api/node_modules/esbuild/lib/main.js";

await build({
  entryPoints: ["apps/api/src/supabase.ts"],
  outfile: "supabase/functions/api/index.js",
  bundle: true, platform: "node", format: "esm", target: "es2022",
  external: ["pg-native"],
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  logLevel: "warning",
});
