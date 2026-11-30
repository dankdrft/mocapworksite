// The receipt: the buyer's only way back to what they paid for.
//
// A sketch. Nothing calls this yet.
//
// Sending is deliberately behind one small function. Whoever carries the mail
// is a decision that gets changed later, usually in a hurry, and the rest of
// the code should not have to know. Resend is the default because it needs one
// API key and no domain gymnastics to start; swapping it means rewriting
// `deliver` and nothing else.
//
// Needs: RESEND_API_KEY, RECEIPT_FROM (e.g. "MocapWork <orders@mocapwork.com>")
//        SITE_URL
import { createClient } from "npm:@supabase/supabase-js@2.45.0";

const SITE = Deno.env.get("SITE_URL") ?? "https://mocapwork.com";

export type Receipt = {
  token: string;
  email: string;
  amount_cents: number;
  currency: string;
  paid_at: string;
  lines: { title: string; price_cents: number }[];
  files: number;
};

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() })
    .format(cents / 100);

const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** The same words in both halves of the mail, so neither can drift. */
export function compose(r: Receipt) {
  const link = `${SITE}/downloads/?order=${r.token}`;
  const bought = r.lines.map((l) => `${l.title} — ${money(l.price_cents, r.currency)}`);

  const text = [
    "Thank you — your animations are ready.",
    "",
    ...bought,
    "",
    `Total ${money(r.amount_cents, r.currency)}`,
    `${r.files} file${r.files === 1 ? "" : "s"} to download.`,
    "",
    "Download them here:",
    link,
    "",
    "Keep this email. That link is how you get back to these files, and it",
    "does not expire. The download buttons on the page do time out after a",
    "few minutes, which is normal — reload the page for fresh ones.",
    "",
    "MocapWork",
  ].join("\n");

  // The charset has to be declared. Without it a mail client is free to read
  // UTF-8 as Latin-1, and the first em dash in "Thank you — your animations"
  // arrives as "â€". Found exactly that way, rendering this in a browser.
  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#0b0b0b;color:#e8e8e6;font:15px/1.6 -apple-system,Segoe UI,Roboto,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:32px 20px">
  <p style="font-size:19px;margin:0 0 24px"><b>Thank you — your animations are ready.</b></p>
  <table style="width:100%;border-collapse:collapse;margin:0 0 20px">
    ${r.lines.map((l) => `<tr>
      <td style="padding:8px 0;border-bottom:1px solid #262626">${escape(l.title)}</td>
      <td style="padding:8px 0;border-bottom:1px solid #262626;text-align:right;white-space:nowrap">${money(l.price_cents, r.currency)}</td>
    </tr>`).join("")}
    <tr>
      <td style="padding:10px 0"><b>Total</b></td>
      <td style="padding:10px 0;text-align:right"><b>${money(r.amount_cents, r.currency)}</b></td>
    </tr>
  </table>
  <p style="margin:0 0 22px;color:#9a9a96">${r.files} file${r.files === 1 ? "" : "s"} to download.</p>
  <p style="margin:0 0 26px">
    <a href="${link}" style="display:inline-block;background:#a3e635;color:#0b0b0b;text-decoration:none;padding:13px 22px;font-weight:600">Download your animations</a>
  </p>
  <p style="margin:0 0 8px;color:#9a9a96;font-size:13px">
    Keep this email. That link is how you get back to these files, and it does
    not expire. The download buttons on the page time out after a few minutes,
    which is normal — reload the page for fresh ones.
  </p>
  <p style="margin:22px 0 0;color:#6b6b68;font-size:12px">MocapWork</p>
</div></body></html>`;

  return { subject: `Your MocapWork download — ${money(r.amount_cents, r.currency)}`, text, html };
}

/** Hand it to whoever carries the mail. Throws if they would not take it. */
async function deliver(to: string, subject: string, text: string, html: string) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: Deno.env.get("RECEIPT_FROM") ?? "MocapWork <orders@mocapwork.com>",
      to: [to],
      subject,
      text,
      html,
    }),
  });
  if (!res.ok) throw new Error(`mail refused (${res.status}): ${(await res.text()).slice(0, 300)}`);
}

/**
 * Send the receipt for one paid order and write down what happened.
 *
 * Never throws. The payment has already gone through by the time this runs,
 * and a mail server having a bad afternoon must not undo a sale or make Stripe
 * replay it. A failure is recorded on the order, where `receipts_outstanding`
 * will show it, and the caller carries on.
 */
export async function sendReceipt(
  db: ReturnType<typeof createClient>,
  orderId: string,
): Promise<{ sent: boolean; why?: string }> {
  try {
    const { data, error } = await db.rpc("receipt_for_order", { p_order: orderId });
    if (error) throw new Error(error.message);
    const r = (Array.isArray(data) ? data[0] : data) as Receipt | undefined;
    if (!r) return { sent: false, why: "no paid order" };
    if (!r.email) throw new Error("the order has no email address");

    const { subject, text, html } = compose(r);
    await deliver(r.email, subject, text, html);

    await db.from("orders").update({
      receipt_sent_at: new Date().toISOString(),
      receipt_error: null,
    }).eq("id", orderId);
    return { sent: true };
  } catch (e) {
    const why = (e as Error).message;
    // the count is what tells a human "this one is not going to fix itself"
    const { data } = await db.from("orders").select("receipt_tries").eq("id", orderId).single();
    await db.from("orders").update({
      receipt_tries: ((data?.receipt_tries as number) ?? 0) + 1,
      receipt_error: why.slice(0, 500),
    }).eq("id", orderId);
    console.error(`receipt for ${orderId} failed: ${why}`);
    return { sent: false, why };
  }
}
