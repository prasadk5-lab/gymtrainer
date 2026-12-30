-- Run this whole file once in Supabase: SQL Editor > New query > paste > Run.

create table public.admins (user_id uuid primary key references auth.users on delete cascade);

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from admins where user_id = auth.uid()) $$;

create table public.trainers (
  id uuid primary key default auth.uid() references auth.users on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  name text not null check (char_length(name) between 2 and 80),
  area text not null default '',
  city text not null default '',
  phone text not null default '' check (char_length(phone) <= 20),
  bio text not null default '' check (char_length(bio) <= 2000),
  gym text not null default '',
  gym_timing text not null default '',
  skills text not null default '',
  years int not null default 0 check (years between 0 and 70),
  photo_url text not null default '' check (photo_url = '' or photo_url like 'https://%'),
  certs jsonb not null default '[]' check (jsonb_typeof(certs) = 'array'),
  services jsonb not null default '[]' check (jsonb_typeof(services) = 'array'),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now()
);

-- Only an admin can change approval status.
create function public.guard_status() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null and not is_admin() then
    if tg_op = 'INSERT' then new.status := 'pending';
    else new.status := old.status; end if;
  end if;
  return new;
end $$;
create trigger guard_status before insert or update on public.trainers
  for each row execute function public.guard_status();

create table public.requests (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null references public.trainers on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  phone text not null check (phone ~ '^\+?[0-9 ]{10,15}$'),
  goal text not null default '' check (char_length(goal) <= 300),
  type text not null check (type in ('trial','enquiry')),
  preferred_date date,
  status text not null default 'new' check (status in ('new','contacted','joined','closed')),
  created_at timestamptz not null default now()
);

-- Simple spam limit for the public request form.
create function public.limit_requests() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.created_at := now();
  if (select count(*) from requests where trainer_id = new.trainer_id and phone = new.phone
        and created_at > now() - interval '1 day') >= 3
     or (select count(*) from requests where trainer_id = new.trainer_id
        and created_at > now() - interval '1 day') >= 50 then
    raise exception 'Too many requests. Please try again tomorrow.';
  end if;
  return new;
end $$;
create trigger limit_requests before insert on public.requests
  for each row execute function public.limit_requests();

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null default auth.uid() references public.trainers on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  phone text not null default '',
  goal text not null default '',
  monthly_fee numeric not null default 0 check (monthly_fee >= 0),
  fee_due date,
  active boolean not null default true,
  workout text not null default '',
  diet text not null default '',
  created_at timestamptz not null default now(),
  unique (id, trainer_id)
);

-- The two-column foreign key stops anyone attaching records to another trainer's client.
create table public.attendance (
  client_id uuid not null,
  trainer_id uuid not null default auth.uid(),
  day date not null,
  primary key (client_id, day),
  foreign key (client_id, trainer_id) references public.clients (id, trainer_id) on delete cascade
);
create table public.weigh_ins (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null,
  trainer_id uuid not null default auth.uid(),
  day date not null,
  kg numeric not null check (kg > 0 and kg < 500),
  note text not null default '',
  foreign key (client_id, trainer_id) references public.clients (id, trainer_id) on delete cascade
);
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null,
  trainer_id uuid not null default auth.uid(),
  paid_on date not null,
  amount numeric not null check (amount > 0),
  months int not null check (months between 1 and 24),
  foreign key (client_id, trainer_id) references public.clients (id, trainer_id) on delete cascade
);

-- Saves a payment and moves the due date in one step.
create function public.record_payment(p_client uuid, p_amount numeric, p_paid_on date, p_months int)
returns date language plpgsql security invoker set search_path = public
as $$
declare next_due date;
begin
  update clients set fee_due = (coalesce(fee_due, p_paid_on) + make_interval(months => p_months))::date
    where id = p_client and trainer_id = auth.uid() returning fee_due into next_due;
  if not found then raise exception 'Client not found'; end if;
  insert into payments (client_id, paid_on, amount, months) values (p_client, p_paid_on, p_amount, p_months);
  return next_due;
end $$;

-- Security rules (row level security)
alter table public.admins enable row level security;
alter table public.trainers enable row level security;
alter table public.requests enable row level security;
alter table public.clients enable row level security;
alter table public.attendance enable row level security;
alter table public.weigh_ins enable row level security;
alter table public.payments enable row level security;

create policy "read approved or own" on public.trainers for select
  using (status = 'approved' or id = auth.uid() or public.is_admin());
create policy "create own" on public.trainers for insert to authenticated
  with check (id = auth.uid());
create policy "update own or admin" on public.trainers for update to authenticated
  using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());

create policy "anyone can ask an approved trainer" on public.requests for insert to anon, authenticated
  with check (status = 'new' and exists (select 1 from public.trainers t where t.id = trainer_id and t.status = 'approved'));
create policy "trainer reads own" on public.requests for select to authenticated using (trainer_id = auth.uid());
create policy "trainer updates own" on public.requests for update to authenticated
  using (trainer_id = auth.uid()) with check (trainer_id = auth.uid());
create policy "trainer deletes own" on public.requests for delete to authenticated using (trainer_id = auth.uid());

create policy "own clients" on public.clients for all to authenticated
  using (trainer_id = auth.uid()) with check (trainer_id = auth.uid());
create policy "own attendance" on public.attendance for all to authenticated
  using (trainer_id = auth.uid()) with check (trainer_id = auth.uid());
create policy "own weigh ins" on public.weigh_ins for all to authenticated
  using (trainer_id = auth.uid()) with check (trainer_id = auth.uid());
create policy "own payments" on public.payments for all to authenticated
  using (trainer_id = auth.uid()) with check (trainer_id = auth.uid());

-- Access for the website's API roles
grant usage on schema public to anon, authenticated;
revoke all on public.admins, public.trainers, public.requests, public.clients,
  public.attendance, public.weigh_ins, public.payments from anon, authenticated;
grant select on public.trainers to anon, authenticated;
grant insert, update on public.trainers to authenticated;
grant insert on public.requests to anon, authenticated;
grant select, update, delete on public.requests to authenticated;
grant select, insert, update, delete on public.clients, public.attendance, public.weigh_ins, public.payments to authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.record_payment(uuid, numeric, date, int) to authenticated;

-- New requests appear in the trainer's screen without refreshing
alter publication supabase_realtime add table public.requests;

-- Profile photos: public to view, each trainer can write only in their own folder
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg']);
create policy "own photo read" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photo add" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photo change" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- Optional trainer profile details
alter table public.trainers add column if not exists instagram text not null default '';
alter table public.trainers add column if not exists facebook text not null default '';
alter table public.trainers add column if not exists languages text not null default '';
alter table public.trainers add column if not exists modes text not null default '';
alter table public.trainers add column if not exists slots text not null default '';
alter table public.trainers add column if not exists audience text not null default '';

-- Work history shown as a timeline on the trainer page
alter table public.trainers add column if not exists work jsonb not null default '[]';
