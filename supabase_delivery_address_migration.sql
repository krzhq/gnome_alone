-- Private, reusable delivery addresses. Idempotent; does not delete existing data.
begin;
create table if not exists public.delivery_addresses (
  "user" bigint primary key references public.users(id) on delete cascade,
  uid uuid not null unique default gen_random_uuid(),
  address text not null check(length(address) between 8 and 1200),
  updated_at timestamptz not null default now()
);
alter table public.delivery_addresses enable row level security;
revoke all on public.delivery_addresses from public, anon, authenticated;
grant all on public.delivery_addresses to service_role;
-- Never permit direct client access to postal addresses. FastAPI checks ownership.
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname='public' and tablename='delivery_addresses' loop
    execute format('drop policy %I on public.delivery_addresses',p.policyname);
  end loop;
end;
$$;
commit;
