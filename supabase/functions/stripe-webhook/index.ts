// Stripe tells us a payment landed; we hand over the files.
//
// A sketch. Nothing calls this yet.
//
// This is the function to be careful with. It is the only thing that turns an
// unpaid order into a paid one, it is reachable by anyone on the internet, and
// if it believed what it was told then "mark order X paid" would be a POST
// anybody could send. So the signature is checked before anything else is
// read, and the body is never parsed as JSON by hand -- constructEventAsync
// does both at once, and refuses a body that does not match the signature.
//
// Deploy:  supabase functions deploy stripe-webhook --no-verify-jwt
//          (--no-verify-jwt because Stripe cannot send a Supabase token; the
//          Stripe signature is what authenticates this, not the JWT)
// Needs:   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
// Then:    point a Stripe endpoint at it for checkout.session.completed,
//          checkout.session.async_payment_succeeded and charge.refunded.
import Stripe from "npm:stripe@16.12.0";
import { createClient } from "npm:@supabase/supabase-js@2.45.0";
import { sendReceipt } from "../_shared/receipt.ts";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2024-06-20",
  httpClient: Stripe.createFetchHttpClient(),
});
const SIGNING_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET")!;

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

Deno.serve(async (req) => {
  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("unsigned", { status: 400 });

  let event: Stripe.Event;
  try {
    // the raw body, not a parsed one: parsing first would change the bytes
    // the signature was computed over
    event = await stripe.webhooks.constructEventAsync(
      await req.text(),
      signature,
      SIGNING_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch (e) {
    // a bad signature is not an error on our side; it is someone knocking
    return new Response(`bad signature: ${(e as Error).message}`, { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.payment_status !== "paid") break;        // still pending
        const orderId = session.metadata?.order_id ?? session.client_reference_id;
        if (!orderId) return new Response("no order on the session", { status: 422 });

        await db
          .from("orders")
          .update({
            stripe_payment_intent: String(session.payment_intent ?? ""),
            email: session.customer_details?.email ?? session.customer_email ?? "",
          })
          .eq("id", orderId);

        // one call does the lot: marks it paid and writes an entitlement a
        // file. It is written to be safe to run twice, because Stripe will
        // send this again if we are slow to answer.
        const { data, error } = await db.rpc("grant_order", { p_order: orderId });
        if (error) return new Response(error.message, { status: 500 });
        console.log(`order ${orderId}: ${data} file(s) granted`);

        // The receipt carries the only copy of the token, so it matters. It
        // still must not decide whether this call succeeded: the money has
        // moved and the files are granted, and answering anything but 2xx
        // here would have Stripe replay a sale that already went through.
        // sendReceipt swallows its own failures and writes them on the order,
        // where receipts_outstanding lists them for someone to chase.
        const { sent, why } = await sendReceipt(db, orderId);
        if (!sent) console.error(`order ${orderId}: receipt NOT sent -- ${why}`);
        break;
      }

      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        // the entitlements stay as a record of what was bought; the status is
        // what the download function looks at, so marking it is enough
        const { error } = await db
          .from("orders")
          .update({ status: "refunded" })
          .eq("stripe_payment_intent", String(charge.payment_intent ?? ""));
        if (error) return new Response(error.message, { status: 500 });
        break;
      }

      default:
        break;      // anything else is Stripe being chatty
    }
  } catch (e) {
    // answering 500 makes Stripe try again, which is what we want for a
    // database hiccup; answering 200 would lose the payment quietly
    return new Response((e as Error).message, { status: 500 });
  }

  return new Response("ok");
});
