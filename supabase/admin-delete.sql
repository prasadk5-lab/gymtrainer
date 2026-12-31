-- Lets an admin permanently delete a trainer profile. Run once in Supabase: SQL Editor > New query > paste > Run.
-- The trainer's clients, attendance, fees, requests and activity are deleted with it. The login account stays.
drop policy if exists "admin deletes trainer" on public.trainers;
create policy "admin deletes trainer" on public.trainers for delete to authenticated using (public.is_admin());
grant delete on public.trainers to authenticated;
