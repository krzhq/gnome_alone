-- Run before deploying corporate import and leaving groups. Safe to rerun.
-- Existing accounts, groups, wishes and exchanges are preserved.
begin;
alter table public.group_removed_members
  add column if not exists reason varchar(12) not null default 'removed';

create table if not exists public.corporate_invitations (
  "group" bigint not null references public.groups(id) on delete cascade,
  username varchar(32) not null,
  uid uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now(),
  primary key ("group", username)
);
create index if not exists corporate_invitations_username_idx
  on public.corporate_invitations(username);
alter table public.corporate_invitations enable row level security;
revoke all on public.corporate_invitations from public, anon, authenticated;
grant all on public.corporate_invitations to service_role;
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname='public' and tablename='corporate_invitations' loop
    execute format('drop policy %I on public.corporate_invitations', p.policyname);
  end loop;
end;
$$;
commit;
