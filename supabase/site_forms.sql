-- MocapWork site forms: where the waitlist and custom-capture forms save.
--
-- Run this once, whole, in the Supabase SQL editor, after cleaning_service.sql
-- (it uses that file's staff list). It is safe to run again.
--
-- Visitors can only add a row. They cannot read, change or remove anything,
-- including what they just sent. Only people on the staff list can see what
-- has come in.

-- ------------------------------------------------------------- waitlist ---
create table if not exists public.waitlist_signups (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  email      text not null check (char_length(email) between 5 and 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  source     text not null default '' check (char_length(source) <= 60)
);
create unique index if not exists waitlist_signups_email on public.waitlist_signups (lower(email));
alter table public.waitlist_signups enable row level security;

drop policy if exists "anyone can join the waitlist" on public.waitlist_signups;
create policy "anyone can join the waitlist" on public.waitlist_signups
  for insert to anon, authenticated with check (true);
drop policy if exists "staff read the waitlist" on public.waitlist_signups;
create policy "staff read the waitlist" on public.waitlist_signups
  for select to authenticated using (public.is_staff());
drop policy if exists "staff remove waitlist entries" on public.waitlist_signups;
create policy "staff remove waitlist entries" on public.waitlist_signups
  for delete to authenticated using (public.is_staff());

-- ------------------------------------------------------ custom requests ---
create table if not exists public.custom_requests (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  name         text not null check (char_length(name) between 1 and 120),
  email        text not null check (char_length(email) between 5 and 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  project_type text not null default '' check (char_length(project_type) <= 60),
  budget_range text not null default '' check (char_length(budget_range) <= 60),
  details      text not null default '' check (char_length(details) <= 5000),
  handled_at   timestamptz,
  notified_at  timestamptz,      -- when it was emailed to staff
  notify_error text              -- why the email did not go, if it did not
);
-- for a table made before the email columns existed
alter table public.custom_requests add column if not exists notified_at timestamptz;
alter table public.custom_requests add column if not exists notify_error text;
alter table public.custom_requests enable row level security;

drop policy if exists "anyone can send a request" on public.custom_requests;
create policy "anyone can send a request" on public.custom_requests
  for insert to anon, authenticated
  with check (handled_at is null and notified_at is null and notify_error is null);
drop policy if exists "staff read requests" on public.custom_requests;
create policy "staff read requests" on public.custom_requests
  for select to authenticated using (public.is_staff());
drop policy if exists "staff change requests" on public.custom_requests;
create policy "staff change requests" on public.custom_requests
  for update to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "staff remove requests" on public.custom_requests;
create policy "staff remove requests" on public.custom_requests
  for delete to authenticated using (public.is_staff());

-- ---------------------------------------------- email each request in ---
-- Once a request is saved, the database calls the notify-request edge
-- function with the new row's id, and that function emails the request to the
-- address in its NOTIFY_TO setting (see supabase/functions/notify-request).
-- The call goes out after the save and cannot undo it. If the function is not
-- deployed yet, or the mail fails, the request is still here and on the staff
-- page.
create extension if not exists pg_net with schema extensions;

create or replace function public.email_new_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform net.http_post(
      url  := 'https://xvrhovcrxqgxjgiluwlu.supabase.co/functions/v1/notify-request',
      body := jsonb_build_object('id', new.id)
    );
  exception when others then
    null;   -- a mail problem must never stop a request being saved
  end;
  return new;
end $$;

drop trigger if exists custom_requests_email on public.custom_requests;
create trigger custom_requests_email after insert on public.custom_requests
  for each row execute function public.email_new_request();

-- ------------------------------------------------- holding back a flood ---
-- The form is open to anyone with curl: the insert policy is `with check`
-- only, and every row fires an email. Nothing stopped a loop from filling the
-- table and the inbox, and burning the Resend quota on the way.
--
-- Two caps, deliberately different in kind. A single address is stopped
-- outright, because the same person sending four requests in an hour is a
-- script. Beyond that the row is still saved and only the *email* is held,
-- because a real customer's request is worth keeping even in the middle of an
-- attack, and the staff page shows it either way. Losing a request is worse
-- than a late email.
create or replace function public.custom_requests_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recent int;
begin
  select count(*) into recent
    from public.custom_requests
   where lower(email) = lower(new.email)
     and created_at > now() - interval '1 hour';
  if recent >= 3 then
    raise exception 'too many requests from this address in the last hour'
      using errcode = '53400';
  end if;
  return new;
end $$;

drop trigger if exists custom_requests_rate on public.custom_requests;
create trigger custom_requests_rate before insert on public.custom_requests
  for each row execute function public.custom_requests_guard();

create or replace function public.email_new_request() returns trigger
language plpgsql security definer set search_path = '' as $$
declare sent int;
begin
  select count(*) into sent
    from public.custom_requests
   where notified_at > now() - interval '1 hour';
  if sent >= 20 then
    update public.custom_requests
       set notify_error = 'held: more than 20 notifications went out in the last hour'
     where id = new.id;
    return new;
  end if;
  begin
    perform net.http_post(
      url  := 'https://xvrhovcrxqgxjgiluwlu.supabase.co/functions/v1/notify-request',
      body := jsonb_build_object('id', new.id)
    );
  exception when others then
    null;   -- a mail problem must never stop a request being saved
  end;
  return new;
end $$;

-- Requests that came in and were never emailed, for whatever reason. The one
-- list worth looking at after a quiet week.
create or replace view public.requests_unnotified as
  select id, created_at, name, email, project_type, budget_range, notify_error
    from public.custom_requests
   where notified_at is null and handled_at is null
   order by created_at desc;
