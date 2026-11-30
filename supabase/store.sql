-- MocapWork store: animations, themed packs, orders and what a buyer may take.
--
-- A sketch. Run it in the Supabase SQL editor of the project the site uses; it
-- is safe to run again. Nothing here is wired to the site yet.
--
-- The shape of it:
--   * `animations` is the sellable record of a clip. The site's index.json
--     stays the shop window and holds no prices and no paths.
--   * A pack is a set of animations, not a folder: a clip can be in several.
--     Size is a property, not a rule, so a thin theme can still ship.
--   * Buying flattens the pack into `entitlements`, one row an animation.
--     A pack changed afterwards does not change what someone already bought.
--   * The FBX files live in a private bucket. Nothing public ever sees a path;
--     a signed link is minted per download by an edge function holding the
--     service key. That is what keeps the preview from becoming the product.
--
-- Staff manage everything through the rules below. Buyers have no login: an
-- order carries a long random token, and the receipt links to it.

create extension if not exists pgcrypto;

-- ----------------------------------------------------------- animations ---
-- One row a clip. `id` is the take id the preview files already use, so the
-- site's index.json and this table line up without a mapping table.
create table if not exists public.animations (
  id          text primary key,                  -- 'ArtGalleryMonday07a'
  title       text not null,                     -- 'Art gallery visit 07 · A'
  duration_s  numeric(7,2) not null,
  pair        text,                              -- both halves of a recording share this
  part        text check (part in ('A', 'B')),
  fbx_path    text not null,                     -- object inside the 'library' bucket, no bucket in it
  fbx_bytes   bigint,
  price_cents int,                               -- null = only sold inside a pack
  published   boolean not null default false,
  added_at    timestamptz not null default now()
);
create index if not exists animations_pair on public.animations (pair) where pair is not null;
alter table public.animations enable row level security;

-- ---------------------------------------------------------------- packs ---
create table if not exists public.packs (
  id          uuid primary key default gen_random_uuid(),
  slug        text unique not null,              -- 'gallery', used in the URL
  title       text not null,
  blurb       text not null default '',
  price_cents int not null,
  currency    text not null default 'usd',
  cover_id    text references public.animations (id) on delete set null,
  published   boolean not null default false,
  sort        int not null default 0,
  created_at  timestamptz not null default now()
);
alter table public.packs enable row level security;

create table if not exists public.pack_items (
  pack_id      uuid not null references public.packs (id) on delete cascade,
  animation_id text not null references public.animations (id) on delete restrict,
  sort         int not null default 0,
  primary key (pack_id, animation_id)
);
alter table public.pack_items enable row level security;

-- Half a two-person recording is half a scene, so a pack holding one side of
-- a pair is almost always a mistake. Not forbidden -- a solo half might be
-- deliberate -- but it should never happen quietly.
create or replace view public.pack_pair_gaps as
  select p.slug, p.title, a.pair, count(*) as halves_in_pack,
         (select count(*) from public.animations x where x.pair = a.pair) as halves_in_all
    from public.pack_items i
    join public.packs p on p.id = i.pack_id
    join public.animations a on a.id = i.animation_id
   where a.pair is not null
   group by p.slug, p.title, a.pair
  having count(*) <> (select count(*) from public.animations x where x.pair = a.pair);

-- What the store page may read: no paths, no unpublished rows.
create or replace view public.store_packs
  with (security_invoker = true) as
  select p.slug, p.title, p.blurb, p.price_cents, p.currency, p.cover_id, p.sort,
         count(i.animation_id) as clips,
         coalesce(sum(a.duration_s), 0) as seconds
    from public.packs p
    left join public.pack_items i on i.pack_id = p.id
    left join public.animations a on a.id = i.animation_id and a.published
   where p.published
   group by p.id;

-- --------------------------------------------------------------- orders ---
-- No buyer accounts. The token is the key to the download page, long enough
-- not to be guessed and carried in the receipt.
create table if not exists public.orders (
  id            uuid primary key default gen_random_uuid(),
  token         text unique not null default encode(gen_random_bytes(24), 'hex'),
  email         text not null,
  amount_cents  int not null,
  currency      text not null default 'usd',
  status        text not null default 'pending' check (status in ('pending', 'paid', 'refunded', 'failed')),
  stripe_session_id text unique,
  stripe_payment_intent text,
  created_at    timestamptz not null default now(),
  paid_at       timestamptz
);
create index if not exists orders_email on public.orders (lower(email));
alter table public.orders enable row level security;

-- Added after the table existed, so they go on with alter rather than inside
-- the create above: "create table if not exists" skips the whole statement on
-- a second run and a new column would never appear.
--
-- The token in the receipt is the buyer's only way back to their files, so
-- whether that receipt actually went is part of the order, not a log line.
alter table public.orders add column if not exists receipt_sent_at timestamptz;
alter table public.orders add column if not exists receipt_tries int not null default 0;
alter table public.orders add column if not exists receipt_error text;

-- Paid for, and no receipt in their hands. This is the list that matters: a
-- row here is someone who has been charged and cannot reach what they bought.
create or replace view public.receipts_outstanding as
  select o.id, o.token, o.email, o.amount_cents, o.currency,
         o.paid_at, o.receipt_tries, o.receipt_error,
         (select count(*) from public.entitlements e where e.order_id = o.id) as files
    from public.orders o
   where o.status = 'paid' and o.receipt_sent_at is null
   order by o.paid_at;

-- What was bought, and what it cost at the time. Prices move; receipts do not.
create table if not exists public.order_items (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.orders (id) on delete cascade,
  pack_id      uuid references public.packs (id) on delete set null,
  animation_id text references public.animations (id) on delete set null,
  title        text not null,                    -- as it read on the day
  price_cents  int not null,
  check (num_nonnulls(pack_id, animation_id) = 1)
);
alter table public.order_items enable row level security;

-- ---------------------------------------------------------- entitlements ---
-- Flattened at purchase: one row a file a buyer may take. Adding a clip to a
-- pack later does not hand it to everyone who bought that pack last month.
create table if not exists public.entitlements (
  order_id     uuid not null references public.orders (id) on delete cascade,
  animation_id text not null references public.animations (id) on delete restrict,
  granted_at   timestamptz not null default now(),
  primary key (order_id, animation_id)
);
alter table public.entitlements enable row level security;

create table if not exists public.downloads (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.orders (id) on delete cascade,
  animation_id text not null references public.animations (id) on delete restrict,
  at           timestamptz not null default now(),
  ip           inet
);
create index if not exists downloads_order on public.downloads (order_id, at);
alter table public.downloads enable row level security;

-- ------------------------------------------------------------ the rules ---
-- Staff do everything. Buyers reach nothing directly: the edge function holds
-- the service key, which skips these rules, and it is the only thing that
-- turns a token into a link.
do $$
declare t text;
begin
  foreach t in array array['animations', 'packs', 'pack_items', 'orders',
                           'order_items', 'entitlements', 'downloads'] loop
    execute format('drop policy if exists "staff manage %1$s" on public.%1$I', t);
    execute format(
      'create policy "staff manage %1$s" on public.%1$I for all to authenticated '
      'using (public.is_staff()) with check (public.is_staff())', t);
  end loop;
end $$;

-- The store page reads packs without signing in, and has to reach animations
-- too, to count a pack and add up its length. Row rules cannot hide a column,
-- and Supabase hands anon select on public tables by default, so the path
-- column is taken away by name. A visitor sees what index.json already tells
-- them -- title, length, which recording it halves -- and never a path.
-- Taken away from the public role only. Staff sign in, so they are
-- `authenticated` and keep the whole row, the path with it.
revoke select on public.animations from anon;
grant select (id, title, duration_s, pair, part, published) on public.animations to anon;

drop policy if exists "anyone reads published animations" on public.animations;
create policy "anyone reads published animations" on public.animations
  for select to anon, authenticated using (published);

drop policy if exists "anyone reads published packs" on public.packs;
create policy "anyone reads published packs" on public.packs
  for select to anon, authenticated using (published);

drop policy if exists "anyone reads items of published packs" on public.pack_items;
create policy "anyone reads items of published packs" on public.pack_items
  for select to anon, authenticated using (
    exists (select 1 from public.packs p where p.id = pack_id and p.published));

-- --------------------------------------------------------------- files ---
insert into storage.buckets (id, name, public, file_size_limit)
values ('library', 'library', false, 104857600)   -- 100 MB a file; the largest take is 33
on conflict (id) do nothing;

drop policy if exists "staff manage the library" on storage.objects;
create policy "staff manage the library" on storage.objects
  for all to authenticated
  using (bucket_id = 'library' and public.is_staff())
  with check (bucket_id = 'library' and public.is_staff());

-- ------------------------------------------------------------ granting ---
-- Called by the Stripe webhook once a payment lands: marks the order paid and
-- writes one entitlement a file, expanding any pack as it stood that moment.
create or replace function public.grant_order(p_order uuid)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.orders set status = 'paid', paid_at = coalesce(paid_at, now())
   where id = p_order and status <> 'paid';

  insert into public.entitlements (order_id, animation_id)
  select p_order, a.id
    from public.order_items oi
    left join public.pack_items pi on pi.pack_id = oi.pack_id
    join public.animations a
      on a.id = coalesce(pi.animation_id, oi.animation_id)
   where oi.order_id = p_order
  on conflict do nothing;

  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.grant_order(uuid) from anon, authenticated;

-- Everything a receipt needs to say, for one order. Kept here rather than
-- assembled in the function so that the webhook and the "send it again" path
-- cannot drift into describing the same order differently.
create or replace function public.receipt_for_order(p_order uuid)
returns table (token text, email text, amount_cents int, currency text,
               paid_at timestamptz, lines jsonb, files int)
language sql stable security definer set search_path = public as $$
  select o.token, o.email, o.amount_cents, o.currency, o.paid_at,
         coalesce((select jsonb_agg(jsonb_build_object('title', oi.title,
                                                       'price_cents', oi.price_cents)
                                    order by oi.title)
                     from public.order_items oi where oi.order_id = o.id), '[]'::jsonb),
         (select count(*)::int from public.entitlements e where e.order_id = o.id)
    from public.orders o
   where o.id = p_order and o.status = 'paid';
$$;
revoke all on function public.receipt_for_order(uuid) from anon, authenticated;

-- Paid orders for an address, for the "send me my links again" path. The
-- caller must answer the same way whether or not this returns anything:
-- a page that says "no orders for that address" is a page that tells a
-- stranger who has bought from you.
create or replace function public.orders_for_email(p_email text)
returns table (order_id uuid, token text, paid_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, o.token, o.paid_at
    from public.orders o
   where lower(o.email) = lower(trim(p_email)) and o.status = 'paid'
   order by o.paid_at desc
   limit 20;
$$;
revoke all on function public.orders_for_email(text) from anon, authenticated;

-- What a token may take. The edge function calls this, then signs each path.
-- It is security definer so the function needs no rights of its own, and it
-- is never granted to anon: a token alone, sent from a browser, gets nothing.
create or replace function public.files_for_token(p_token text)
returns table (order_id uuid, animation_id text, title text, fbx_path text)
language sql stable security definer set search_path = public as $$
  select o.id, a.id, a.title, a.fbx_path
    from public.orders o
    join public.entitlements e on e.order_id = o.id
    join public.animations a on a.id = e.animation_id
   where o.token = p_token and o.status = 'paid'
   order by a.title;
$$;
revoke all on function public.files_for_token(text) from anon, authenticated;
