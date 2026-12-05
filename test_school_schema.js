/**
 * Tests the school schema (supabase/migrations/20261204000000_schools.sql) in an in-process Postgres (PGlite).
 *
 * The Supabase pieces it needs are stubbed here: the auth schema (auth.users and auth.uid()) and the anon /
 * authenticated roles. Everything else is the real migration file, run unchanged, and every rule the product depends
 * on is checked: a school always has an administrator, people join only by code, teachers wait for approval, nothing
 * is seeded, grades are private to their student, staff write, and nothing leaks between schools.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const MIGRATIONS = fs.readdirSync(path.join(__dirname, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql')).sort();

const ADMIN = '00000000-0000-4000-8000-00000000000a';
const ADMIN2 = '00000000-0000-4000-8000-00000000000b';
const TEACHER = '00000000-0000-4000-8000-0000000000c1';
const STUDENT = '00000000-0000-4000-8000-000000000001';
const STUDENT2 = '00000000-0000-4000-8000-000000000002';
const LOOSE = '00000000-0000-4000-8000-0000000000ff';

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
  for (const id of [ADMIN, ADMIN2, TEACHER, STUDENT, STUDENT2, LOOSE]) {
    await db.query('insert into auth.users (id) values ($1)', [id]);
  }
  // every migration in order, exactly as `supabase db push` applies them
  for (const file of MIGRATIONS) {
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
    assert.ok(failed, `expected the database to refuse: ${sql.slice(0, 80)}`);
    if (pattern) assert.match(failed.message, pattern);
    return failed;
  }
  const count = async (userId, table, where = 'true') => (await as(userId, `select count(*)::int as n from public.${table} where ${where}`)).rows[0].n;

  // ------------------------------------------------------------ a school exists only with an administrator
  await refused(null, `select count(*) from public.schools`, [], /permission denied/);
  await refused(null, `select * from create_school('Apex Academy', 'Dana Admin')`, [], /permission denied|Sign in first/);
  await refused(ADMIN, `insert into public.schools (name, code) values ('Forged', 'FORGED00')`, [], /permission denied/);
  await refused(ADMIN, `insert into public.memberships (user_id, school_id, role, full_name) values ($1, gen_random_uuid(), 'admin', 'Forged')`, [ADMIN], /permission denied/);
  const created = (await as(ADMIN, `select * from create_school($1, $2)`, ['Apex Academy', 'Dana Admin'])).rows[0];
  assert.match(created.school_code, /^[A-Z0-9]{8}$/);
  await refused(ADMIN, `select * from create_school('Second School', 'Dana Admin')`, [], /already belongs to a school/);
  assert.strictEqual(await count(ADMIN, 'memberships', `role = 'admin' and status = 'active'`), 1, 'the creator is the active administrator');

  // ------------------------------------------------------------ joining needs a real code and a sensible role
  await refused(STUDENT, `select * from join_school($1, $2, 'student', $3)`, ['NOTACODE', 'Sam Student', '2026-001'], /does not exist|no administrator/);
  await refused(STUDENT, `select * from join_school($1, $2, 'admin', $3)`, [created.school_code, 'Sam Student', '2026-001'], /Choose student or teacher/);
  await as(STUDENT, `select * from join_school($1, $2, 'student', $3)`, [created.school_code.toLowerCase(), 'Sam Student', '2026-001']);
  await refused(STUDENT, `select * from join_school($1, $2, 'student', $3)`, [created.school_code, 'Sam Again', '2026-002'], /already belongs to a school/);
  await as(STUDENT2, `select * from join_school($1, $2, 'student', $3)`, [created.school_code, 'Pat Student', '2026-002']);
  const teacherJoin = (await as(TEACHER, `select * from join_school($1, $2, 'teacher', $3)`, [created.school_code, 'Tess Teacher', ''])).rows[0];
  assert.strictEqual(teacherJoin.membership_status, 'pending', 'a teacher waits for the administrator');

  // a pending teacher sees nothing from the school
  assert.strictEqual(await count(TEACHER, 'schools'), 0, 'a pending teacher cannot see the school');
  assert.strictEqual(await count(TEACHER, 'memberships', `user_id = '${TEACHER}'`), 1, 'but sees their own request');
  await refused(TEACHER, `select * from approve_member($1)`, [TEACHER], /Only the administrator/);
  await refused(STUDENT, `select * from approve_member($1)`, [TEACHER], /Only the administrator/);
  await as(ADMIN, `select * from approve_member($1)`, [TEACHER]);
  assert.strictEqual(await count(TEACHER, 'schools', `id = '${created.school_id}'`), 1, 'after approval the teacher sees the school');

  // ------------------------------------------------------------ nothing is seeded
  assert.strictEqual(await count(STUDENT, 'subjects'), 0, 'no subjects until staff add them');
  assert.strictEqual(await count(STUDENT, 'grades'), 0, 'no grades until staff add them');
  assert.strictEqual(await count(STUDENT, 'topics'), 0);
  assert.strictEqual(await count(STUDENT, 'schedules'), 0);

  // ------------------------------------------------------------ administrator and approved teacher write; students read
  await as(ADMIN, `insert into public.subjects (school_id, name, max_marks, credits, created_by)
    select school_id, 'Mathematics', 100, 4, $1 from public.memberships where user_id = $1`, [ADMIN]);
  await as(TEACHER, `insert into public.topics (school_id, subject_id, title, due_date, created_by)
    select school_id, id, 'Chapter 4 problem set', current_date + 3, $1 from public.subjects where name = 'Mathematics'`, [TEACHER]);
  await as(TEACHER, `insert into public.schedules (school_id, subject_id, title, weekday, starts_at, ends_at, room, created_by)
    select school_id, id, 'Maths lesson', 2, '09:00', '10:00', 'Room 4', $1 from public.subjects where name = 'Mathematics'`, [TEACHER]);
  assert.strictEqual(await count(STUDENT, 'subjects'), 1, 'the student sees the subject the school added');
  assert.strictEqual(await count(STUDENT, 'topics'), 1, 'and the topic written by the teacher');
  assert.strictEqual(await count(STUDENT, 'schedules'), 1, 'and the schedule written by the teacher');
  await refused(STUDENT, `insert into public.subjects (school_id, name) select school_id, 'Forged subject' from public.memberships where user_id = $1`, [STUDENT], /row-level security|permission denied/);
  await as(STUDENT, `update public.subjects set max_marks = 1`);
  assert.strictEqual(await count(STUDENT, 'subjects', `max_marks = 100`), 1, 'a student cannot change the school data');

  // grades: staff record them; each student sees only their own
  await as(TEACHER, `insert into public.grades (school_id, student_id, subject_id, term, obtained, recorded_by)
    select (select school_id from public.memberships where user_id = $1), $2, id, 'Term 1', 88, $1 from public.subjects where name = 'Mathematics'`, [TEACHER, STUDENT]);
  assert.strictEqual(await count(STUDENT, 'grades'), 1, 'the student sees their own grade');
  assert.strictEqual(await count(STUDENT2, 'grades'), 0, 'another student does not');
  assert.strictEqual(await count(TEACHER, 'grades'), 1, 'the teacher sees the school grades');
  await refused(STUDENT, `insert into public.grades (school_id, student_id, subject_id, obtained) select school_id, $1, id, 100 from public.subjects`, [STUDENT], /row-level security|permission denied/);
  await refused(TEACHER, `insert into public.grades (school_id, student_id, subject_id, obtained) select school_id, $1, id, 150 from public.subjects where name = 'Mathematics'`, [STUDENT], /cannot be more than the subject maximum/);
  await as(ADMIN, `update public.grades set obtained = 91 where student_id = $1`, [STUDENT]);
  assert.strictEqual((await as(STUDENT, `select obtained::int as v from public.grades`)).rows[0].v, 91, 'a change by staff reaches the student');

  // ------------------------------------------------------------ schools are closed to each other
  const other = (await as(ADMIN2, `select * from create_school('Other School', 'Olu Other')`)).rows[0];
  assert.notStrictEqual(other.school_code, created.school_code);
  await as(ADMIN2, `insert into public.subjects (school_id, name) select school_id, 'Biology' from public.memberships where user_id = $1`, [ADMIN2]);
  assert.strictEqual(await count(ADMIN, 'subjects', `name = 'Biology'`), 0, 'the first school never sees the other school');
  assert.strictEqual(await count(ADMIN2, 'subjects', `name = 'Mathematics'`), 0, 'and the other school never sees the first');
  await refused(ADMIN2, `insert into public.grades (school_id, student_id, subject_id, obtained)
    select m.school_id, $1, s.id, 10 from public.memberships m, public.subjects s where m.user_id = $2 and s.name = 'Biology'`, [STUDENT, ADMIN2], /must belong to this school/);
  assert.strictEqual(await count(STUDENT, 'schools', `id = '${other.school_id}'`), 0, 'a student cannot read another school');
  assert.strictEqual(await count(LOOSE, 'schools'), 0, 'a signed-in account without a school sees nothing');

  // ------------------------------------------------------------ members are removed only by the administrator
  await refused(TEACHER, `select * from remove_member($1)`, [STUDENT], /Only the administrator/);
  await refused(STUDENT, `select * from remove_member($1)`, [TEACHER], /Only the administrator/);
  await refused(ADMIN, `select * from remove_member($1)`, [ADMIN], /No removable member/);
  await refused(ADMIN, `delete from public.memberships where user_id = $1`, [ADMIN], /permission denied/);
  await as(ADMIN, `select * from remove_member($1)`, [STUDENT2]);
  assert.strictEqual(await count(ADMIN, 'memberships', `user_id = '${STUDENT2}'`), 0, 'the administrator removes a student');
  assert.strictEqual(await count(STUDENT, 'memberships', `role = 'admin'`), 1, 'students see the administrator');
  await as(ADMIN, `select * from remove_member($1)`, [TEACHER]);
  assert.strictEqual(await count(ADMIN, 'memberships', `user_id = '${TEACHER}'`), 0, 'and removes a teacher');
  assert.strictEqual(await count(ADMIN, 'memberships', `role = 'admin' and status = 'active'`), 1, 'the school keeps its administrator');

  console.log('✓ Schools: a school is created only with its administrator; people join only with the code.');
  console.log('✓ Teachers: they wait for the administrator to approve them, then write subjects, grades, topics and schedules.');
  console.log('✓ Nothing is seeded: new schools and students start with no subjects, grades, topics or schedules.');
  console.log('✓ Students read the school data and only their own grades; they cannot change anything the school shares.');
  console.log('✓ Schools are isolated, and only the administrator removes members.');
  await db.close();
}

main().then(() => console.log('\nAll school schema checks passed.')).catch((err) => {
  console.error('School schema test FAILED:', err);
  process.exit(1);
});
