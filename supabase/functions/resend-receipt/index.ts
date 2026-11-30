// "Send me my download links again."
//
// A sketch. Nothing calls this yet.
//
// The receipt holds the only copy of the order token, so a lost email is a
// lost purchase. This is the way back: give the address you paid with and the
// receipt goes out again.
//
// It answers the same thing whichever way it goes. "No orders for that
// address" would turn this into a way of asking whether somebody has bought
// from MocapWork, one address at a time, from anywhere in the world. So the
// page says "if we have orders for that address, they are on their way",
// always, and the only place the truth appears is in the mailbox of whoever
// actually owns the address.
//
// Deploy:  supabase functions deploy resend-receipt --no-verify-jwt
// Needs:   RESEND_API_KEY, RECEIPT_FROM, SITE_URL
import { createClient } from "npm:@supabase/supabase-js@2.45.0";
import { sendReceipt } from "../_shared/receipt.ts";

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

// The one answer, whatever happened.
const SAME = JSON.stringify({
  ok: true,
  message: "If we have orders for that address, the receipt is on its way.",
});
const same = () =>
  new Response(SAME, { headers: { ...CORS, "content-type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return same();

  let email = "";
  try {
    email = String(((await req.json()) as { email?: string }).email ?? "").trim();
  } catch {
    return same();
  }
  if (!email || email.length > 320 || !/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(email)) return same();

  try {
    const { data, error } = await db.rpc("orders_for_email", { p_email: email });
    if (error) throw new Error(error.message);

    // Several orders go out as several receipts, which is what someone asking
    // for "my downloads" means. Capped by the function at twenty.
    for (const o of (data ?? []) as { order_id: string }[]) {
      const { sent, why } = await sendReceipt(db, o.order_id);
      if (!sent) console.error(`resend for ${o.order_id} failed: ${why}`);
    }
  } catch (e) {
    // Still the same answer. A buyer who cannot be told why is no worse off
    // than a stranger who must not be told anything; the log is where this
    // gets noticed.
    console.error(`resend-receipt: ${(e as Error).message}`);
  }

  return same();
});
