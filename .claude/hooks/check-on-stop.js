// Stop: se há mudança em .ts/.tsx/.sql, roda lint:sql e typecheck. Falha devolve o erro ao Claude (exit 2), uma vez por parada.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
if (input.stop_hook_active) process.exit(0); // já voltou uma vez: não entra em laço
const cwd = input.cwd ?? process.cwd();
const changed = execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" }).split("\n").filter((l) => /\.(tsx?|sql)$/.test(l.trim()));
if (!changed.length) process.exit(0);

const failures = [];
for (const [name, args] of [["lint:sql", ["lint:sql"]], ["typecheck", ["typecheck"]]]) {
  const r = spawnSync("pnpm", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) failures.push(`pnpm ${name} falhou:\n${(r.stdout + r.stderr).split("\n").slice(-15).join("\n")}`);
}
if (failures.length) { console.error(failures.join("\n\n")); process.exit(2); }
