// PreToolUse (Edit|Write|MultiEdit): migration já versionada é histórico aplicado; só arquivo NOVO em db/migrations passa.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const file = String(input.tool_input?.file_path ?? "");
const rel = file.replace(/^.*?\/(db\/migrations\/[^/]+\.sql)$/, "$1");
if (!/^db\/migrations\/[^/]+\.sql$/.test(rel)) process.exit(0);

let tracked = true;
try { execFileSync("git", ["ls-files", "--error-unmatch", rel], { stdio: "ignore", cwd: input.cwd ?? process.cwd() }); } catch { tracked = false; }
if (!tracked) process.exit(0);

console.error(`Bloqueado: ${rel} já está versionada e pode estar aplicada no Supabase. Crie uma nova migration (próximo número) em vez de editar esta.`);
process.exit(2);
