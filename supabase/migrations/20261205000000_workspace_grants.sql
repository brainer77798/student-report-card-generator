-- Apex Grade Studio: a signed-in account may read and save its own workspace row.
-- The row-level rules (20261203000000_workspaces.sql) decide WHICH row; these grants decide whether the signed-in
-- role may touch the table at all. Without them every save fails with "permission denied for table workspaces".
-- Saving is an upsert (insert ... on conflict do update), so the role needs select, insert and update.
-- Run once: Supabase Dashboard -> SQL Editor -> New query -> paste -> Run. Safe to run again.

grant usage on schema public to authenticated;
grant select, insert, update on public.workspaces to authenticated;

-- The public (anonymous) role never reads or writes a workspace.
revoke all on public.workspaces from anon;
