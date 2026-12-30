-- Trainer activity. Run once in Supabase: SQL Editor > New query > paste > Run.
create table if not exists public.activity (
  id bigint generated always as identity primary key,
  trainer_id uuid not null default auth.uid() references public.trainers on delete cascade,
  page text not null check (page in ('dashboard','clients','profile')),
  action text not null default 'view' check (action in ('view','profile_save','client_added')),
  seconds int not null default 0 check (seconds between 0 and 3600),
  created_at timestamptz not null default now()
);
create index if not exists activity_trainer_time on public.activity (trainer_id, created_at);
alter table public.activity enable row level security;

-- Trainers can only add their own rows. Nobody can read or edit the table directly.
revoke all on public.activity from anon, authenticated;
grant insert (page, action, seconds) on public.activity to authenticated;
drop policy if exists activity_add on public.activity;
create policy activity_add on public.activity for insert to authenticated with check (trainer_id = auth.uid());

-- Rows older than 90 days are removed as new ones arrive.
create or replace function public.trim_activity() returns trigger
language plpgsql security definer set search_path = public
as $$ begin delete from activity where created_at < now() - interval '90 days'; return null; end $$;
drop trigger if exists trim_activity on public.activity;
create trigger trim_activity after insert on public.activity for each statement execute function public.trim_activity();

-- Summary for the Admin page. Returns nothing to anyone who is not an admin.
create or replace function public.activity_summary()
returns table (name text, status text, last_active timestamptz, days_7 bigint, dashboard_secs bigint, clients_secs bigint, profile_secs bigint, profile_saves bigint, clients_added bigint)
language sql stable security definer set search_path = public
as $$
  select t.name, t.status, max(a.created_at),
    count(distinct (a.created_at at time zone 'Asia/Kolkata')::date) filter (where (a.created_at at time zone 'Asia/Kolkata')::date > (now() at time zone 'Asia/Kolkata')::date - 7),
    coalesce(sum(a.seconds) filter (where a.page = 'dashboard' and a.created_at > now() - interval '30 days'), 0),
    coalesce(sum(a.seconds) filter (where a.page = 'clients' and a.created_at > now() - interval '30 days'), 0),
    coalesce(sum(a.seconds) filter (where a.page = 'profile' and a.created_at > now() - interval '30 days'), 0),
    count(a.id) filter (where a.action = 'profile_save' and a.created_at > now() - interval '30 days'),
    count(a.id) filter (where a.action = 'client_added' and a.created_at > now() - interval '30 days')
  from trainers t left join activity a on a.trainer_id = t.id
  where is_admin()
  group by t.id, t.name, t.status
  order by max(a.created_at) desc nulls last
$$;
revoke all on function public.activity_summary() from public, anon;
grant execute on function public.activity_summary() to authenticated;
