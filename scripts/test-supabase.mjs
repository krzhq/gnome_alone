// Real PostgreSQL engine (WASM), with only Supabase's auth schema/roles stubbed.
import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const db = new PGlite()
const first = '11111111-1111-4111-8111-111111111111'
const second = '22222222-2222-4222-8222-222222222222'
const sql = await readFile(new URL('../supabase_init.sql', import.meta.url), 'utf8')
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
  `)
  // Existing accounts are backfilled; user-supplied Telegram identity is ignored.
  await db.query('insert into auth.users(id, raw_user_meta_data) values ($1, $2)',
    [first, JSON.stringify({ full_name: 'First', telegram_id: 'fake' })])
  await db.exec(sql)
  await db.exec(sql)
  let result = await db.query('select * from public.profiles where id=$1', [first])
  assert.equal(result.rows[0].full_name, 'First')
  assert.equal(result.rows[0].telegram_id, null)
  await db.query('insert into auth.users(id,raw_user_meta_data,raw_app_meta_data) values ($1,$2,$3)',
    [second, JSON.stringify({ full_name: 'Second' }), JSON.stringify({ telegram_id: '200' })])
  await db.query(`update auth.users set raw_user_meta_data='{"full_name":"Updated"}' where id=$1`, [second])
  result = await db.query('select * from public.profiles where id=$1', [second])
  assert.equal(result.rows[0].full_name, 'Updated')
  assert.equal(result.rows[0].telegram_id, '200')
  await db.query(`insert into public.users(auth_user_id,telegram,name) values ($1,'100','First'),($2,'200','Second')`, [first, second])
  await db.exec(`
    insert into public.groups(owner,name,budget,draw_at,gift_at,code) values(1,'Xmas',5000,now(),now()+interval '1 day','secret');
    insert into public.members("group","user",wishlist) values(1,1,'[]'),(1,2,'["private wish"]');
    insert into public.pairs("group",giver,receiver) values(1,1,2),(1,2,1);
    insert into public.messages(pair,sender,text) values(2,2,'secret sender');
  `)
  // Rerun after inserting data, including Auth backfill and policies.
  await db.exec(sql)
  const migration = await readFile(new URL('../supabase_chat_advent_migration.sql', import.meta.url), 'utf8')
  await db.exec(migration)
  await db.exec(migration)
  assert.equal((await db.query('select * from public.users')).rows.length, 2, 'migration preserves users')
  assert.equal((await db.query('select * from public.groups')).rows.length, 1, 'migration preserves exchanges')
  await db.exec(`
    insert into public.telegram_chats(chat_id,title) values(-100123,'Friends');
    insert into public.telegram_chat_members(chat_id,telegram_id,"user") values(-100123,100,1);
    insert into public.advent_deliveries(chat_id,telegram_id,"user",day,scheduled_at,phrase) values(-100123,100,1,'2026-12-05',now(),42);
  `)
  await db.exec(migration)
  assert.equal((await db.query('select * from public.advent_deliveries')).rows.length, 1, 'rerun preserves scheduled wishes')
  const management = await readFile(new URL('../supabase_group_management_migration.sql', import.meta.url), 'utf8')
  await db.exec(management)
  await db.exec(`insert into public.group_removed_members("group","user") values (1,2)`)
  await db.exec(management)
  assert.equal((await db.query('select * from public.group_removed_members')).rows.length, 1)
  assert.equal((await db.query('select * from public.groups')).rows.length, 1)
  const fundsMigration = await readFile(new URL('../supabase_gift_funds_migration.sql', import.meta.url), 'utf8')
  await db.exec(fundsMigration)
  await db.exec(`
    insert into public.gift_funds(id,"group",creator,recipient,goal,target_minor,deadline)
    values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,1,2,'Gift',100000,now()+interval '1 day');
    insert into public.gift_fund_members(fund,"user") values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1);
  `)
  await db.exec(fundsMigration)
  assert.equal((await db.query('select * from public.gift_funds')).rows.length, 1, 'fund migration preserves existing funds')
  assert.equal((await db.query('select * from public.users')).rows.length, 2, 'fund migration preserves users')
  const addressMigration = await readFile(new URL('../supabase_delivery_address_migration.sql', import.meta.url), 'utf8')
  await db.exec(addressMigration)
  await db.exec(`insert into public.delivery_addresses("user",address) values(2,'Private recipient address, house 10')`)
  await db.exec(addressMigration)
  assert.equal((await db.query('select * from public.delivery_addresses')).rows.length, 1, 'address migration preserves saved addresses')
  const corporate = await readFile(new URL('../supabase_corporate_leave_migration.sql', import.meta.url), 'utf8')
  await db.exec(corporate)
  await db.exec(`insert into public.corporate_invitations("group",username) values(1,'gnome_friend')`)
  await db.exec(corporate)
  assert.equal((await db.query('select * from public.corporate_invitations')).rows.length, 1)
  assert.equal((await db.query('select reason from public.group_removed_members')).rows[0].reason, 'removed')
  await db.exec(`set role authenticated; set request.jwt.claim.sub = '${first}';`)
  for (const table of ['profiles', 'users', 'members']) {
    const rows = await db.query(`select * from public.${table}`)
    assert.equal(rows.rows.length, 1, `${table}: only own row is visible`)
  }
  await db.exec(`update public.profiles set full_name='Mine' where id='${first}'`)
  await assert.rejects(db.exec(`update public.profiles set telegram_id='200'`), /permission denied/)
  for (const table of ['pairs', 'messages', 'groups', 'sessions', 'draw_archives', 'auth_deletion_jobs', 'telegram_chats', 'telegram_chat_members', 'advent_deliveries', 'telegram_updates', 'group_removed_members', 'gift_funds', 'gift_fund_members', 'delivery_addresses', 'corporate_invitations']) {
    await assert.rejects(db.exec(`select * from public.${table}`), /permission denied/)
  }
  await db.exec(`reset role; set role anon`)
  await assert.rejects(db.exec('select * from public.profiles'), /permission denied/)
  await db.exec(`reset role; set role service_role`)
  assert.equal((await db.query('select * from public.pairs')).rows.length, 2)
  await db.exec('reset role')
  await db.query('delete from auth.users where id=$1', [second])
  assert.equal((await db.query('select * from public.profiles where id=$1', [second])).rows.length, 0)
  assert.equal((await db.query('select * from public.users where auth_user_id=$1', [second])).rows.length, 0)
  assert.equal((await db.query('select * from public.pairs')).rows.length, 0)
  assert.equal((await db.query('select * from public.gift_funds')).rows.length, 0)
  assert.equal((await db.query('select * from public.gift_fund_members')).rows.length, 0)
  assert.equal((await db.query('select * from public.delivery_addresses')).rows.length, 0)
  console.log('Supabase SQL passed: repeated init, Auth backfill/insert/update/cascade, RLS, identity protection, private pairs/chat.')
} finally {
  await db.close()
}
