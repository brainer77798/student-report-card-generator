-- Apex Grade Studio: every account gets its workspace row when the account is created.
-- The row starts empty ({}); the app treats an empty row as "no workspace yet" and starts a blank one. The row is
-- removed with the account (on delete cascade), so nothing is left behind. Safe to run again.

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
