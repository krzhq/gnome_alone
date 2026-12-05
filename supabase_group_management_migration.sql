-- Run once (safe to rerun) before deploying organizer management endpoints.
-- Keeps existing users, memberships, exchanges and wishes intact.
begin;
create table if not exists public.group_removed_members (
  "group" bigint not null references public.groups(id) on delete cascade,
  "user" bigint not null references public.users(id) on delete cascade,
  uid uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now(),
  primary key("group", "user")
);
create index if not exists group_removed_members_user_idx on public.group_removed_members("user");
alter table public.group_removed_members enable row level security;
revoke all on public.group_removed_members from public, anon, authenticated;
grant all on public.group_removed_members to service_role;
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname='public' and tablename='group_removed_members' loop
    execute format('drop policy %I on public.group_removed_members', p.policyname);
  end loop;
end;
$$;
commit;
