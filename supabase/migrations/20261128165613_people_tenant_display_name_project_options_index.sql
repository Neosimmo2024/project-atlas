set local lock_timeout = '2s';
set local statement_timeout = '30s';
create index if not exists people_tenant_display_name_options_idx on public.people (tenant_id, display_name) include (id);
comment on index public.people_tenant_display_name_options_idx is 'Supports tenant-scoped project people selector ORDER BY display_name LIMIT 200; fixes production statement timeout observed 2026-11-28. No change to RLS or contact data.';
