-- Apex Grade Studio: one private workspace per account (students, marks, tasks).
-- Run once: Supabase Dashboard -> SQL Editor -> New query -> paste -> Run. Safe to run again.

create table if not exists public.workspaces (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.workspaces enable row level security;

-- An account can read, create and change only its own row. Nobody else can see it.
drop policy if exists "workspace: own row can be read" on public.workspaces;
create policy "workspace: own row can be read" on public.workspaces
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "workspace: own row can be created" on public.workspaces;
create policy "workspace: own row can be created" on public.workspaces
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "workspace: own row can be changed" on public.workspaces;
create policy "workspace: own row can be changed" on public.workspaces
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Keep the row's timestamp current on every save.
create or replace function public.touch_workspace() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists workspaces_touch on public.workspaces;
create trigger workspaces_touch before update on public.workspaces
  for each row execute function public.touch_workspace();

-- The signed-in role may read and save its own row (upsert needs select, insert and update).
-- Without these grants every save fails with "permission denied for table workspaces".
grant usage on schema public to authenticated;
grant select, insert, update on public.workspaces to authenticated;
revoke all on public.workspaces from anon;

-- Every account gets its workspace row when the account is created (empty until the first change).
-- The app treats an empty row as "no workspace yet". The row goes with the account (on delete cascade).
create or replace function public.create_workspace_for_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.workspaces (user_id, data)
  values (new.id, '{}'::jsonb)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke execute on function public.create_workspace_for_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_workspace on auth.users;
create trigger on_auth_user_created_workspace
  after insert on auth.users
  for each row execute function public.create_workspace_for_new_user();

-- Accounts that already exist get their row now.
insert into public.workspaces (user_id, data)
select id, '{}'::jsonb from auth.users
on conflict (user_id) do nothing;
