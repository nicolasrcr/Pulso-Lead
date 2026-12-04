---
name: nova-migration
description: Cria uma migration do Pulso-Lead com o teste de banco correspondente, seguindo as regras de multi-tenancy. Use ao adicionar ou alterar tabela, policy ou função em db/.
disable-model-invocation: true
---

# Nova migration

Argumento: o que a migration faz, em poucas palavras (por exemplo `tabela de cupons`).

1. Descubra o próximo número: `ls db/migrations | tail -1`. Nunca edite migration existente; o hook `block-applied-migrations` bloqueia.
2. Escreva primeiro o teste em `db/tests/<nome>.sql` (RED): `begin; ... do $$ ... raise exception ... end $$; rollback;`. Use `db/tests/seguranca.sql` e `db/tests/rls_por_projeto.sql` como modelo. Rode e confirme que falha.
3. Escreva `db/migrations/00NN_<nome>.sql`:
   - Tabela de negócio: `organization_id uuid not null references organizations(id)`, `project_id uuid not null references projects(id)`, chave primária, dinheiro em `*_cents` inteiro.
   - `alter table ... enable row level security; ... force row level security;` e policy `for all to app_user using (project_id = any(((select app.visible_project_ids()))::uuid[])) with check (...)`. Conceda só o necessário a `app_user`.
   - Índice em toda coluna de `project_id` e de chave estrangeira que a aplicação filtra ou junta.
   - Função em `app.*`: `security definer set search_path = pg_catalog, public`, depois `revoke all on function ... from public; grant execute on function ... to app_user;`.
4. Verifique num Postgres descartável: `DATABASE_URL=... scripts/run-db-tests.sh` e `pnpm lint:sql`. Tudo verde antes de seguir.
5. Rode o subagente `tenant-isolation-reviewer` no diff.
6. Aplicar no Supabase só com pedido explícito do usuário (`apply_migration`).
