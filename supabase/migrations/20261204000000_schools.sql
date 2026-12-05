-- Apex Grade Studio: schools, administrators, students and their school data.
--
-- Rules this file enforces in the database itself (not only in the app):
--   1. A school is created only by create_school(), which makes the creator its administrator in the same
--      transaction. There is no way to have a school without an administrator, or an administrator without a school.
--   2. Students join with the school code (join_school). A code only ever points at a school that has an administrator.
--   3. Nothing is seeded: a new school and a new student start empty. Grades, subjects, topics and schedules exist only
--      when an administrator (or the student, for their own grades) saves them.
--   4. Row-level security: administrators and approved teachers write the school's subjects, grades, topics and
--      schedules; a student reads their own grades and the school's shared data and writes nothing the school shares;
--      only an administrator approves teachers or removes members; a pending teacher sees nothing until approved.
--   5. Changes are pushed to students live through Supabase Realtime (the publication at the end of this file).
--
-- Run with:  npm run setup:cloud   (see SUPABASE_SETUP.md)  or paste into the SQL Editor.

-- ---------------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------------

create table if not exists public.schools (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 2 and 120),
  code       text not null unique check (code ~ '^[A-Z0-9]{8}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.memberships (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  school_id  uuid not null references public.schools (id) on delete cascade,
  role       text not null check (role in ('admin', 'teacher', 'student')),
  -- teachers join as 'pending' and see nothing from the school until an administrator approves them
  status     text not null default 'active' check (status in ('pending', 'active')),
  full_name  text not null check (char_length(full_name) between 2 and 120),
  roll_no    text not null default '' check (char_length(roll_no) <= 40),
  joined_at  timestamptz not null default now(),
  check (role <> 'admin' or status = 'active')
);
create index if not exists memberships_school_idx on public.memberships (school_id);

create table if not exists public.subjects (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 80),
  max_marks   numeric(9,2) not null default 100 check (max_marks > 0 and max_marks <= 100000),
  credits     numeric(4,1) not null default 1 check (credits > 0 and credits <= 20),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (school_id, name)
);

create table if not exists public.grades (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools (id) on delete cascade,
  student_id  uuid not null references auth.users (id) on delete cascade,
  subject_id  uuid not null references public.subjects (id) on delete cascade,
  term        text not null default 'Current term' check (char_length(term) between 1 and 60),
  obtained    numeric(9,2) not null check (obtained >= 0),
  recorded_by uuid references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  unique (student_id, subject_id, term)
);
create index if not exists grades_school_idx on public.grades (school_id);

create table if not exists public.topics (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools (id) on delete cascade,
  subject_id  uuid references public.subjects (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 200),
  body        text not null default '' check (char_length(body) <= 4000),
  due_date    date,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists topics_school_idx on public.topics (school_id);

create table if not exists public.schedules (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools (id) on delete cascade,
  subject_id  uuid references public.subjects (id) on delete set null,
  title       text not null check (char_length(title) between 1 and 120),
  weekday     smallint not null check (weekday between 1 and 7),
  starts_at   time not null,
  ends_at     time not null,
  room        text not null default '' check (char_length(room) <= 60),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists schedules_school_idx on public.schedules (school_id);

-- ---------------------------------------------------------------------------------------------------------------
-- Helpers used by the policies (security definer: they read memberships without re-triggering its own policies)
-- ---------------------------------------------------------------------------------------------------------------

-- The school of the signed-in account, once its membership is active (a pending teacher has none yet).
create or replace function public.my_school() returns uuid
language sql stable security definer set search_path = public as $$
  select school_id from public.memberships where user_id = auth.uid() and status = 'active'
$$;

create or replace function public.am_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships where user_id = auth.uid() and role = 'admin' and status = 'active')
$$;

-- Administrators and approved teachers manage the school's subjects, grades, topics and schedules.
create or replace function public.can_teach() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships where user_id = auth.uid() and role in ('admin', 'teacher') and status = 'active')
$$;

-- A school always keeps at least one administrator.
create or replace function public.keep_one_admin() returns trigger
language plpgsql as $$
begin
  if (tg_op = 'DELETE' and old.role = 'admin') or (tg_op = 'UPDATE' and old.role = 'admin' and new.role <> 'admin') then
    if not exists (select 1 from public.memberships
                   where school_id = old.school_id and role = 'admin' and user_id <> old.user_id) then
      raise exception 'A school must keep at least one administrator.';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists memberships_keep_admin on public.memberships;
create trigger memberships_keep_admin before update or delete on public.memberships
  for each row execute function public.keep_one_admin();

-- Grades belong to a student of the same school, and never exceed the subject's maximum.
create or replace function public.check_grade() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  subject_school uuid;
  subject_max numeric;
  student_school uuid;
begin
  select school_id, max_marks into subject_school, subject_max from public.subjects where id = new.subject_id;
  select school_id into student_school from public.memberships where user_id = new.student_id and role = 'student' and status = 'active';
  if subject_school is distinct from new.school_id or student_school is distinct from new.school_id then
    raise exception 'The student and the subject must belong to this school.';
  end if;
  if new.obtained > subject_max then
    raise exception 'Marks cannot be more than the subject maximum (%).', subject_max;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists grades_check on public.grades;
create trigger grades_check before insert or update on public.grades
  for each row execute function public.check_grade();

-- ---------------------------------------------------------------------------------------------------------------
-- Creating a school and joining one (the only ways rows enter schools and memberships)
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.create_school(p_school_name text, p_admin_name text)
returns table (school_id uuid, school_code text)
language plpgsql security definer set search_path = public as $$
declare
  new_id uuid;
  new_code text;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;
  if exists (select 1 from public.memberships where user_id = auth.uid()) then
    raise exception 'This account already belongs to a school.';
  end if;
  if char_length(trim(coalesce(p_school_name, ''))) < 2 then
    raise exception 'The school name must be at least 2 characters.';
  end if;
  loop
    new_code := upper(substr(md5(random()::text || clock_timestamp()::text || auth.uid()::text), 1, 8));
    exit when not exists (select 1 from public.schools where code = new_code);
  end loop;
  insert into public.schools (name, code) values (trim(p_school_name), new_code) returning id into new_id;
  insert into public.memberships (user_id, school_id, role, full_name)
    values (auth.uid(), new_id, 'admin', trim(coalesce(p_admin_name, 'Administrator')));
  return query select new_id, new_code;
end;
$$;

create or replace function public.join_school(p_code text, p_full_name text, p_role text, p_roll_no text)
returns table (school_id uuid, school_name text, membership_status text)
language plpgsql security definer set search_path = public as $$
declare
  found_id uuid;
  found_name text;
  new_status text;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;
  if exists (select 1 from public.memberships where user_id = auth.uid()) then
    raise exception 'This account already belongs to a school.';
  end if;
  if p_role not in ('student', 'teacher') then
    raise exception 'Choose student or teacher.';
  end if;
  select s.id, s.name into found_id, found_name from public.schools s
    where s.code = upper(trim(coalesce(p_code, '')))
      and exists (select 1 from public.memberships m where m.school_id = s.id and m.role = 'admin');
  if found_id is null then
    raise exception 'That school code does not exist, or its school has no administrator yet.';
  end if;
  -- students start at once; teachers wait for an administrator to approve them
  new_status := case when p_role = 'student' then 'active' else 'pending' end;
  insert into public.memberships (user_id, school_id, role, status, full_name, roll_no)
    values (auth.uid(), found_id, p_role, new_status, trim(coalesce(p_full_name, '')), trim(coalesce(p_roll_no, '')));
  return query select found_id, found_name, new_status;
end;
$$;

-- Administrators approve pending teachers, and remove students or teachers. Nobody else can change membership.
create or replace function public.approve_member(p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.am_admin() then
    raise exception 'Only the administrator can approve people.';
  end if;
  update public.memberships set status = 'active'
    where user_id = p_user_id and school_id = public.my_school() and role = 'teacher' and status = 'pending';
  if not found then
    raise exception 'No pending teacher with that id in this school.';
  end if;
end;
$$;

create or replace function public.remove_member(p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.am_admin() then
    raise exception 'Only the administrator can remove people.';
  end if;
  delete from public.memberships
    where user_id = p_user_id and school_id = public.my_school() and role <> 'admin';
  if not found then
    raise exception 'No removable member with that id in this school.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------------------------------------------

alter table public.schools     enable row level security;
alter table public.memberships enable row level security;
alter table public.subjects    enable row level security;
alter table public.grades      enable row level security;
alter table public.topics      enable row level security;
alter table public.schedules   enable row level security;

-- schools: members can read their own school; nobody inserts a school except create_school()
drop policy if exists "schools: members read their school" on public.schools;
create policy "schools: members read their school" on public.schools
  for select to authenticated using (id = public.my_school());

-- memberships: everyone sees their own row; an administrator sees their school's members and can remove students
drop policy if exists "memberships: read own, admins read school" on public.memberships;
drop policy if exists "memberships: read own, school sees its administrators, admins read school" on public.memberships;
drop policy if exists "memberships: read own, staff read the school" on public.memberships;
create policy "memberships: read own, staff read the school" on public.memberships
  for select to authenticated using (
    user_id = auth.uid()
    or (school_id = public.my_school() and (role = 'admin' or public.can_teach()))
  );

-- deletions go through remove_member() (administrator only); no direct delete policy is needed

-- subjects, topics, schedules: the school reads; administrators write
drop policy if exists "subjects: school reads" on public.subjects;
create policy "subjects: school reads" on public.subjects for select to authenticated using (school_id = public.my_school());
drop policy if exists "subjects: staff write" on public.subjects;
create policy "subjects: staff write" on public.subjects for all to authenticated
  using (school_id = public.my_school() and public.can_teach()) with check (school_id = public.my_school() and public.can_teach());

drop policy if exists "topics: school reads" on public.topics;
create policy "topics: school reads" on public.topics for select to authenticated using (school_id = public.my_school());
drop policy if exists "topics: staff write" on public.topics;
create policy "topics: staff write" on public.topics for all to authenticated
  using (school_id = public.my_school() and public.can_teach()) with check (school_id = public.my_school() and public.can_teach());

drop policy if exists "schedules: school reads" on public.schedules;
create policy "schedules: school reads" on public.schedules for select to authenticated using (school_id = public.my_school());
drop policy if exists "schedules: staff write" on public.schedules;
create policy "schedules: staff write" on public.schedules for all to authenticated
  using (school_id = public.my_school() and public.can_teach()) with check (school_id = public.my_school() and public.can_teach());

-- grades: administrators see and write the school's grades; a student sees only their own
drop policy if exists "grades: admins all, students read own" on public.grades;
create policy "grades: admins all, students read own" on public.grades for select to authenticated
  using (school_id = public.my_school() and (public.can_teach() or student_id = auth.uid()));
drop policy if exists "grades: staff write" on public.grades;
create policy "grades: staff write" on public.grades for all to authenticated
  using (school_id = public.my_school() and public.can_teach()) with check (school_id = public.my_school() and public.can_teach());

-- ---------------------------------------------------------------------------------------------------------------
-- Privileges: signed-in users only; nothing for anonymous visitors
-- ---------------------------------------------------------------------------------------------------------------

revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon;
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.subjects, public.grades, public.topics, public.schedules to authenticated;
grant select on public.memberships to authenticated;
grant select on public.schools to authenticated;
revoke insert, update, delete on public.memberships from authenticated;
revoke insert, update, delete on public.schools from authenticated;
revoke execute on function public.create_school(text, text) from public, anon;
revoke execute on function public.join_school(text, text, text, text) from public, anon;
revoke execute on function public.approve_member(uuid) from public, anon;
revoke execute on function public.remove_member(uuid) from public, anon;
grant execute on function public.create_school(text, text) to authenticated;
grant execute on function public.join_school(text, text, text, text) to authenticated;
grant execute on function public.approve_member(uuid) to authenticated;
grant execute on function public.remove_member(uuid) to authenticated;
grant execute on function public.can_teach() to authenticated;
grant execute on function public.my_school() to authenticated;
grant execute on function public.am_admin() to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Live sync: changes reach students' screens through Supabase Realtime (policies still apply to every change)
-- ---------------------------------------------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.subjects, public.grades, public.topics, public.schedules;
  end if;
exception when duplicate_object then
  null;
end;
$$;
