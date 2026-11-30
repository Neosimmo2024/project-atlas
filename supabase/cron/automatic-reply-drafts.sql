-- psql -v reply_service_origin=https://<tested-immutable-mail-worker>.vercel.app
-- Configuration only: no migration, new privilege, secret disclosure or campaign mutation.
select cron.schedule(
  'atlas-automatic-reply-drafts',
  '*/5 * * * *',
  format($job$
    select net.http_post(
      url := %L,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'atlas_recruitment_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 55000
    );
  $job$, :'reply_service_origin' || '/api/internal/mailbox/prepare-drafts')
);
