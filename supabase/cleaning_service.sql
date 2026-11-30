-- MocapWork staff cleaning service: database setup.
--
-- Run this once, whole, in the Supabase SQL editor of the project the site
-- uses. It is safe to run again. Afterwards:
--   1. Give each staff member a login: Authentication > Users > Add user >
--      Create new user, with their email and a password, auto-confirmed.
--   2. Put each of them on the staff list:
--        insert into public.staff (user_id, email)
--        select id, email from auth.users where email = 'person@example.com';
--   3. If the project is used for nothing else, switch off public sign-ups
--      in the Authentication settings. The rules below do not depend on it.
--
-- Only people on the staff list can see or queue jobs or touch the files.
-- The worker on the studio PC signs in with the service key, which skips
-- these rules; that key never goes in the website.

-- ---------------------------------------------------------------- staff ---
create table if not exists public.staff (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  email    text not null,
  added_at timestamptz not null default now()
);
alter table public.staff enable row level security;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where user_id = auth.uid());
$$;

drop policy if exists "staff see the staff list" on public.staff;
create policy "staff see the staff list" on public.staff
  for select to authenticated using (public.is_staff());

-- ----------------------------------------------------------------- jobs ---
create table if not exists public.cleaning_jobs (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) default auth.uid(),
  customer_name  text not null default '',
  customer_email text not null default '',
  note           text not null default '',
  preset         text not null default 'standard' check (preset in ('light', 'standard', 'strong')),
  original_name  text not null,
  raw_path       text not null,                 -- in the raw-takes bucket
  raw_bytes      bigint,
  status         text not null default 'queued' check (status in ('queued', 'processing', 'done', 'failed')),
  attempts       int not null default 0,
  worker         text,
  started_at     timestamptz,
  finished_at    timestamptz,
  cleaned_path   text,                          -- in the cleaned-takes bucket
  report_path    text,
  summary        jsonb,
  error          text,
  delivered_at   timestamptz
);
create index if not exists cleaning_jobs_queue on public.cleaning_jobs (status, created_at);
alter table public.cleaning_jobs enable row level security;

drop policy if exists "staff read jobs" on public.cleaning_jobs;
create policy "staff read jobs" on public.cleaning_jobs
  for select to authenticated using (public.is_staff());
drop policy if exists "staff add jobs" on public.cleaning_jobs;
create policy "staff add jobs" on public.cleaning_jobs
  for insert to authenticated with check (public.is_staff());
drop policy if exists "staff change jobs" on public.cleaning_jobs;
create policy "staff change jobs" on public.cleaning_jobs
  for update to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "staff remove jobs" on public.cleaning_jobs;
create policy "staff remove jobs" on public.cleaning_jobs
  for delete to authenticated using (public.is_staff());

-- The worker takes the oldest waiting job. Two workers never get the same one.
create or replace function public.claim_cleaning_job(worker_name text)
returns setof public.cleaning_jobs
language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.cleaning_jobs j
     set status = 'processing', started_at = now(), finished_at = null,
         worker = worker_name, attempts = j.attempts + 1, error = null
   where j.id = (
           select q.id from public.cleaning_jobs q
            where q.status = 'queued'
            order by q.created_at
            limit 1
            for update skip locked)
  returning j.*;
end;
$$;
revoke all on function public.claim_cleaning_job(text) from public, anon, authenticated;
grant execute on function public.claim_cleaning_job(text) to service_role;

-- ---------------------------------------------------------------- files ---
-- Private buckets. Customers only ever get a time-limited link to one file.
-- 50 MB a file, which is also the most a free Supabase project accepts.
insert into storage.buckets (id, name, public, file_size_limit)
values ('raw-takes', 'raw-takes', false, 52428800),
       ('cleaned-takes', 'cleaned-takes', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "staff upload raw takes" on storage.objects;
create policy "staff upload raw takes" on storage.objects
  for insert to authenticated with check (bucket_id = 'raw-takes' and public.is_staff());
drop policy if exists "staff read takes" on storage.objects;
create policy "staff read takes" on storage.objects
  for select to authenticated using (bucket_id in ('raw-takes', 'cleaned-takes') and public.is_staff());
drop policy if exists "staff remove takes" on storage.objects;
create policy "staff remove takes" on storage.objects
  for delete to authenticated using (bucket_id in ('raw-takes', 'cleaned-takes') and public.is_staff());
