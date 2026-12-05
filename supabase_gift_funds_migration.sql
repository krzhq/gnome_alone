-- Gift collections. Safe to rerun; existing users/exchanges are preserved.
begin;
create table if not exists public.gift_funds (
  id uuid primary key default gen_random_uuid(),
  request_key uuid not null default gen_random_uuid(),
  "group" bigint not null references public.groups(id) on delete cascade,
  creator bigint not null references public.users(id) on delete cascade,
  recipient bigint not null references public.users(id) on delete cascade,
  goal varchar(180) not null,
  target_minor bigint not null check(target_minor > 0),
  deadline timestamptz not null,
  created_at timestamptz not null default now(),
  check(creator <> recipient),
  unique("group", creator, request_key)
);
create table if not exists public.gift_fund_members (
  fund uuid not null references public.gift_funds(id) on delete cascade,
  "user" bigint not null references public.users(id) on delete cascade,
  state varchar(12) not null default 'invited' check(state in ('invited','paid','left')),
  amount_minor bigint not null default 0 check(amount_minor >= 0),
  invited_at timestamptz not null default now(),
  paid_at timestamptz,
  primary key(fund, "user")
);
create index if not exists gift_funds_group_idx on public.gift_funds("group");
create index if not exists gift_funds_creator_idx on public.gift_funds(creator);
create index if not exists gift_funds_recipient_idx on public.gift_funds(recipient);
create index if not exists gift_fund_members_user_idx on public.gift_fund_members("user", state);
-- Raw tables reveal the excluded recipient by comparison: never expose via Data API.
do $$
declare t text; p record;
begin
  foreach t in array array['gift_funds','gift_fund_members'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant all on public.%I to service_role',t);
    for p in select policyname from pg_policies where schemaname='public' and tablename=t loop
      execute format('drop policy %I on public.%I',p.policyname,t);
    end loop;
  end loop;
end;
$$;
commit;
