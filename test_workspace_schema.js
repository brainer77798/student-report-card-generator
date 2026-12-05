/**
 * Tests the workspace table (supabase/migrations/20261203000000_workspaces.sql and its grants,
 * 20261205000000_workspace_grants.sql) in an in-process Postgres (PGlite).
 *
 * The app saves a workspace with the same statement PostgREST runs for an upsert: insert ... on conflict do update.
 * That needs select, insert and update on the table for the signed-in role. The Supabase pieces are stubbed (the
 * auth schema, auth.uid() and the anon / authenticated roles); everything else is the real migration file.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const GRANTS = '20261205000000_workspace_grants.sql';
const MIGRATIONS = fs.readdirSync(path.join(__dirname, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql')).sort();

const ME = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';
const NEW = '00000000-0000-4000-8000-0000000000a3'; // an account created after the migrations ran

// What PostgREST sends for POST /rest/v1/workspaces?on_conflict=user_id with Prefer: resolution=merge-duplicates
const UPSERT = 'insert into public.workspaces (user_id, data) values ($1, $2::jsonb) on conflict (user_id) do update set data = excluded.data';
const LOAD = 'select data from public.workspaces where user_id = $1';

const PRELUDE = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
`;

async function main() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(PRELUDE);
  for (const id of [ME, OTHER]) {
    await db.query('insert into auth.users (id) values ($1)', [id]);
  }

  // every migration in order, as `supabase db push` applies them, except the grants (checked on their own below)
  for (const file of MIGRATIONS.filter((f) => f !== GRANTS)) {
    await db.exec(fs.readFileSync(path.join(__dirname, 'supabase', 'migrations', file), 'utf8'));
  }

  async function as(userId, sql, params = []) {
    await db.exec(`reset role; set request.jwt.claim.sub = '${userId || ''}';`);
    await db.exec(userId ? 'set role authenticated;' : 'set role anon;');
    return db.query(sql, params);
  }
  async function refused(userId, sql, params, pattern) {
    let failed = null;
    try {
      await as(userId, sql, params);
    } catch (err) {
      failed = err;
    }
    assert.ok(failed, `expected the database to refuse: ${sql.slice(0, 70)}`);
    assert.match(failed.message, pattern);
  }

  // ------------------------------------------------------------ every account has its row from the moment it is created
  await db.exec('reset role;');
  const rowsFor = async (id) => (await db.query('select data from public.workspaces where user_id = $1', [id])).rows;
  assert.deepStrictEqual((await rowsFor(ME))[0].data, {}, 'accounts that existed before the migration got their row');
  await db.query('insert into auth.users (id) values ($1)', [NEW]);
  assert.deepStrictEqual((await rowsFor(NEW))[0].data, {}, 'a new account gets an empty row when it is created');
  console.log('✓ Every account gets its workspace row when it is created; accounts that already existed got one too.');

  // ------------------------------------------------------------ without the grants, a signed-in save is refused
  // This is the failure the app reports as "permission denied for table workspaces" until the grants are run.
  await refused(ME, UPSERT, [ME, '{"classData":{"students":[]}}'], /permission denied for table workspaces/);
  await refused(ME, LOAD, [ME], /permission denied for table workspaces/);
  console.log('✓ Without the grants, a signed-in save and load are refused with "permission denied for table workspaces".');

  // ------------------------------------------------------------ the grants migration, run once and again (as the owner)
  await db.exec('reset role;');
  await db.exec(fs.readFileSync(path.join(__dirname, 'supabase', 'migrations', GRANTS), 'utf8'));
  await db.exec(fs.readFileSync(path.join(__dirname, 'supabase', 'migrations', GRANTS), 'utf8'));

  // ------------------------------------------------------------ a signed-in account saves and reads its own row
  await as(ME, UPSERT, [ME, JSON.stringify({ classData: { students: [{ name: 'Ada Lovelace' }] } })]);
  let rows = (await as(ME, LOAD, [ME])).rows;
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].data.classData.students[0].name, 'Ada Lovelace');

  // saving again replaces the row (upsert), it does not add a second one
  await as(ME, UPSERT, [ME, JSON.stringify({ classData: { students: [{ name: 'Ada Lovelace' }, { name: 'Alan Turing' }] } })]);
  rows = (await as(ME, LOAD, [ME])).rows;
  assert.strictEqual(rows.length, 1, 'one row per account');
  assert.strictEqual(rows[0].data.classData.students.length, 2);
  const count = (await as(ME, 'select count(*)::int as n from public.workspaces where user_id = $1', [ME])).rows[0].n;
  assert.strictEqual(count, 1);
  console.log('✓ A signed-in account saves its workspace and reads it back; saving again replaces its single row.');

  // ------------------------------------------------------------ other accounts' rows stay private
  await as(OTHER, UPSERT, [OTHER, JSON.stringify({ classData: { students: [{ name: 'Only Olu' }] } })]);
  rows = (await as(ME, LOAD, [OTHER])).rows;
  assert.strictEqual(rows.length, 0, 'another account cannot read the row');
  await refused(ME, 'insert into public.workspaces (user_id, data) values ($1, $2::jsonb)', [OTHER, '{}'], /row-level security/);
  await refused(ME, UPSERT, [OTHER, '{"classData":{"students":[]}}'], /row-level security/);
  rows = (await as(OTHER, LOAD, [OTHER])).rows;
  assert.strictEqual(rows[0].data.classData.students[0].name, 'Only Olu', 'the other row is unchanged');
  console.log('✓ Accounts see and change only their own row, even with the grants in place.');

  // ------------------------------------------------------------ anonymous visitors and deletes are refused
  await refused(null, 'select count(*) from public.workspaces', [], /permission denied/);
  await refused(null, UPSERT, [ME, '{}'], /permission denied/);
  await refused(ME, 'delete from public.workspaces where user_id = $1', [ME], /permission denied/);
  console.log('✓ Anonymous visitors cannot touch the table; the app never deletes a workspace row directly.');

  // the empty row of a new account is its own, and it goes with the account
  const own = (await as(NEW, LOAD, [NEW])).rows;
  assert.strictEqual(own.length, 1, 'the new account reads its own row');
  assert.deepStrictEqual(own[0].data, {}, 'and it is still empty');
  assert.strictEqual((await as(ME, LOAD, [NEW])).rows.length, 0, 'other accounts do not see it');
  await db.exec('reset role;');
  await db.query('delete from auth.users where id = $1', [NEW]);
  assert.strictEqual((await rowsFor(NEW)).length, 0, 'deleting the account removes its workspace row');
  console.log('✓ A new account reads its own empty row, other accounts cannot, and deleting the account removes the row.');

  await db.exec('reset role;');
  console.log('\nWorkspace table checks passed.');
}

main().catch((err) => {
  console.error('Workspace table test FAILED:', err);
  process.exit(1);
});
