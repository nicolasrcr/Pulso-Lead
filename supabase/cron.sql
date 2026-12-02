-- Rodar uma vez no SQL Editor, depois de publicar a função e definir CRON_SECRET nela.
-- Antes: guarde o MESMO valor no Vault (painel > Project Settings > Vault) com o nome pulso_cron_secret.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(name, schedule, format($job$
  select net.http_post(
    url := 'https://nifuwnwrpcvhiyzlokff.supabase.co/functions/v1/api/sync?job=%s',
    headers := jsonb_build_object('x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'pulso_cron_secret')),
    timeout_milliseconds := 60000)
$job$, job))
from (values ('pulso-frequente', '*/5 * * * *', 'frequent'), ('pulso-horario', '7 * * * *', 'hourly')) as j(name, schedule, job);
