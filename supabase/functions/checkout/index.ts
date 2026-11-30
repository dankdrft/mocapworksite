// Start a Stripe checkout for a pack, or for single animations.
//
// A sketch. Nothing calls this yet.
//
// The one rule that matters here: the browser says *what* is being bought, and
// never *what it costs*. Prices are read out of the database on this side. A
// page that posts its own prices is a page where a two hundred dollar pack
// sells for a penny, and nobody finds out until the month's takings are short.
//
// Deploy:  supabase functions deploy checkout
// Needs:   STRIPE_SECRET_KEY, SITE_URL
//          SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set for you.
import Stripe from "npm:stripe@16.12.0";
import { createClient } from "npm:@supabase/supabase-js@2.45.0";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2024-06-20",
  httpClient: Stripe.createFetchHttpClient(),
});

// The service key skips row rules, which is exactly why it lives here and
// never in the site. Everything below decides for itself what it will answer.
const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const SITE = Deno.env.get("SITE_URL") ?? "https://mocapwork.com";
const CORS = {
  "Access-Control-Allow-Origin": SITE,
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const fail = (status: number, why: string) =>
  new Response(JSON.stringify({ error: why }), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return fail(405, "POST only");

  let want: { packs?: string[]; animations?: string[]; email?: string };
  try {
    want = await req.json();
  } catch {
    return fail(400, "expected JSON");
  }

  const packSlugs = [...new Set(want.packs ?? [])].slice(0, 20);
  const animationIds = [...new Set(want.animations ?? [])].slice(0, 100);
  if (!packSlugs.length && !animationIds.length) return fail(400, "nothing to buy");

  // ---- what it costs, from here, never from the caller --------------------
  const lines: Stripe.Checkout.SessionCreateParams.LineItem[] = [];
  const items: Record<string, unknown>[] = [];
  let total = 0;
  let currency = "usd";

  if (packSlugs.length) {
    const { data, error } = await db
      .from("packs")
      .select("id, slug, title, price_cents, currency, published")
      .in("slug", packSlugs);
    if (error) return fail(500, error.message);
    const live = (data ?? []).filter((p) => p.published);
    if (live.length !== packSlugs.length) return fail(404, "a pack is not on sale");
    for (const p of live) {
      currency = p.currency;
      total += p.price_cents;
      items.push({ pack_id: p.id, title: p.title, price_cents: p.price_cents });
      lines.push({
        quantity: 1,
        price_data: {
          currency: p.currency,
          unit_amount: p.price_cents,
          product_data: { name: p.title, description: "MocapWork animation pack" },
        },
      });
    }
  }

  if (animationIds.length) {
    const { data, error } = await db
      .from("animations")
      .select("id, title, price_cents, published")
      .in("id", animationIds);
    if (error) return fail(500, error.message);
    // price_cents null means "only sold inside a pack", so it is not a price
    // of zero and must not quietly become one
    const live = (data ?? []).filter((a) => a.published && a.price_cents !== null);
    if (live.length !== animationIds.length) return fail(404, "an animation is not on sale");
    for (const a of live) {
      total += a.price_cents!;
      items.push({ animation_id: a.id, title: a.title, price_cents: a.price_cents });
      lines.push({
        quantity: 1,
        price_data: {
          currency,
          unit_amount: a.price_cents!,
          product_data: { name: a.title, description: "MocapWork animation" },
        },
      });
    }
  }

  // ---- an order first, so a payment always has somewhere to land ----------
  const { data: order, error: orderError } = await db
    .from("orders")
    .insert({ email: want.email ?? "", amount_cents: total, currency })
    .select("id, token")
    .single();
  if (orderError) return fail(500, orderError.message);

  const { error: itemError } = await db
    .from("order_items")
    .insert(items.map((i) => ({ ...i, order_id: order.id })));
  if (itemError) return fail(500, itemError.message);

  // ---- hand it to Stripe --------------------------------------------------
  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: lines,
      customer_email: want.email || undefined,
      // the order id travels with the payment, so the webhook knows what
      // landed without having to guess from the amount
      client_reference_id: order.id,
      metadata: { order_id: order.id },
      success_url: `${SITE}/downloads/?order=${order.token}`,
      cancel_url: `${SITE}/store/`,
    });
    await db.from("orders").update({ stripe_session_id: session.id }).eq("id", order.id);
    return new Response(JSON.stringify({ url: session.url }), {
      headers: { ...CORS, "content-type": "application/json" },
    });
  } catch (e) {
    // the order stays, pending and unpaid, which is what we want: a row to
    // look at rather than a payment with nothing behind it
    return fail(502, `stripe: ${(e as Error).message}`);
  }
});
