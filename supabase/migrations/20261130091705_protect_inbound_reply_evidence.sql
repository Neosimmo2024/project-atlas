-- Reply recipients and send locks are server-owned. A generic task edit must not
-- reset an accepted/uncertain send, or invent an inbound message to send against.
create or replace function public.protect_inbound_reply_task()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if coalesce(auth.jwt()->>'role', '') in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.metadata->>'source' = 'recruitment_candidate_reply' then
        raise exception 'Inbound reply tasks are created by the mailbox service';
      end if;
    elsif old.metadata->>'source' = 'recruitment_candidate_reply' or new.metadata->>'source' = 'recruitment_candidate_reply' then
      if new.metadata is distinct from old.metadata
        or new.tenant_id is distinct from old.tenant_id
        or new.person_id is distinct from old.person_id
        or new.project_id is distinct from old.project_id
        or new.interaction_id is distinct from old.interaction_id
        or new.organization_id is distinct from old.organization_id
        or new.relationship_id is distinct from old.relationship_id
        or new.source_type is distinct from old.source_type
        or new.source_id is distinct from old.source_id then
        raise exception 'Inbound reply evidence and send state are server-owned';
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.protect_inbound_reply_task() from public, anon, authenticated;
create trigger protect_inbound_reply_task before insert or update on public.tasks
for each row execute function public.protect_inbound_reply_task();

create or replace function public.protect_mailbox_journal()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  reserved text[] := array['planethoster_imap', 'brevo_inbound_parsing', 'brevo_outbound_journal', 'atlas_direct_reply'];
begin
  if coalesce(auth.jwt()->>'role', '') in ('authenticated', 'anon') then
    if new.metadata->>'source' = any(reserved) then
      raise exception 'Mailbox evidence is server-owned';
    end if;
    if tg_op = 'UPDATE' and old.metadata->>'source' = any(reserved) then
      raise exception 'Mailbox evidence is server-owned';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.protect_mailbox_journal() from public, anon, authenticated;
create trigger protect_mailbox_journal before insert or update on public.timeline_events
for each row execute function public.protect_mailbox_journal();
