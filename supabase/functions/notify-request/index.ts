// Email each new custom-capture request (the home page's contact form) to staff.
//
// The form saves the request first (assets/forms.js). Then a trigger in
// supabase/site_forms.sql calls this with the new row's id. This reads the row
// back with the service key, so a call can only ever send a request that really
// came in, and only once: the row is marked before the mail goes out.
//
// A mail problem never loses a request. It stays in the table and on the staff
// page either way, and `notify_error` on the row says what went wrong.
//
// One file on purpose, so it can be pasted into the Supabase dashboard.
//
// Deploy:  supabase functions deploy notify-request --no-verify-jwt
//          or Edge Functions > Deploy a new function > Via editor, name it
//          notify-request, paste this file, and turn JWT verification off.
//          The database calls it with no login; the id check below is the lock.
// Needs:   RESEND_API_KEY   an API key from resend.com
//          NOTIFY_TO        where requests go. Kept out of this file because
//                           the repository is public.
//          NOTIFY_FROM      optional. Without it, mail comes from Resend's test
//                           sender, which only delivers to the address that owns
//                           the Resend account. Once mocapwork.com is verified
//                           with Resend, set it to something like
//                           "MocapWork <requests@mocapwork.com>".
import { createClient } from "npm:@supabase/supabase-js@2.45.0";

// The project's secret key: the new kind if it has one, the legacy service
// role key if not. Both are provided to every function by Supabase.
function serverKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}") as Record<string, string>;
    const key = keys.default ?? Object.values(keys)[0];
    if (key) return key;
  } catch { /* not set or not JSON: use the legacy key */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}

const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey(), { auth: { persistSession: false } });

export type CustomRequest = {
  name: string;
  email: string;
  project_type: string;
  budget_range: string;
  details: string;
};

const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const oneLine = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim();

/** The same words in both halves of the mail, so neither can drift. */
export function compose(r: CustomRequest) {
  const name = oneLine(r.name) || "someone";
  const type = oneLine(r.project_type);
  const rows: [string, string][] = [
    ["Name", name],
    ["Email", oneLine(r.email)],
    ["Project type", type || "Not given"],
    ["Budget", oneLine(r.budget_range) || "Not given"],
  ];
  const details = String(r.details ?? "").trim() || "(They left this blank.)";

  const subject = `Custom capture request from ${name}${type ? `: ${type}` : ""}`.slice(0, 200);

  const text = [
    "New custom capture request from mocapwork.com",
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    "What they need:",
    details,
    "",
    "Hit reply to answer them. It's also on the staff page: https://mocapwork.com/staff/",
  ].join("\n");

  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#0b0b0b;color:#e8e8e6;font:15px/1.6 -apple-system,Segoe UI,Roboto,sans-serif">
<div style="max-width:600px;margin:0 auto;padding:28px 20px">
  <p style="margin:0 0 18px;font-size:18px"><b>New custom capture request</b></p>
  <table style="border-collapse:collapse;margin:0 0 20px">
    ${rows.map(([k, v]) => `<tr>
      <td style="padding:4px 18px 4px 0;color:#9a9a96;white-space:nowrap;vertical-align:top">${k}</td>
      <td style="padding:4px 0">${escape(v)}</td>
    </tr>`).join("")}
  </table>
  <p style="margin:0 0 6px;color:#9a9a96">What they need</p>
  <p style="margin:0 0 24px;white-space:pre-wrap;border-left:2px solid #a3e635;padding-left:12px">${escape(details)}</p>
  <p style="margin:0;color:#6b6b68;font-size:13px">Hit reply to answer them. It's also on the
    <a href="https://mocapwork.com/staff/" style="color:#a3e635">staff page</a>.</p>
</div></body></html>`;

  return { subject, text, html };
}

/** Hand it to whoever carries the mail. Throws if they would not take it. */
async function deliver(to: string, replyTo: string, m: ReturnType<typeof compose>) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: Deno.env.get("NOTIFY_FROM") || "MocapWork site <onboarding@resend.dev>",
      to: [to],
      reply_to: replyTo,
      subject: m.subject,
      text: m.text,
      html: m.html,
    }),
  });
  if (!res.ok) throw new Error(`mail refused (${res.status}): ${(await res.text()).slice(0, 300)}`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const answer = (status: number) => new Response(null, { status });

Deno.serve(async (req) => {
  if (req.method !== "POST") return answer(405);
  let id = "";
  try {
    id = String(((await req.json()) as { id?: unknown }).id ?? "");
  } catch { /* not JSON: falls to the check below */ }
  if (!UUID.test(id)) return answer(400);

  // Mark the row before sending, so two calls for one request cannot both mail it.
  const { data: row, error } = await db.from("custom_requests")
    .update({ notified_at: new Date().toISOString(), notify_error: null })
    .eq("id", id)
    .is("notified_at", null)
    .select("name, email, project_type, budget_range, details")
    .maybeSingle();
  if (error) {
    console.error(`notify-request ${id}: ${error.message}`);
    return answer(500);
  }
  if (!row) return answer(200);   // already sent, or no such request: nothing to do

  try {
    const to = Deno.env.get("NOTIFY_TO");
    if (!to) throw new Error("NOTIFY_TO is not set");
    await deliver(to, (row as CustomRequest).email, compose(row as CustomRequest));
    return answer(200);
  } catch (e) {
    const why = (e as Error).message.slice(0, 500);
    console.error(`notify-request ${id}: ${why}`);
    // un-mark it so it can go again, and say why on the row
    await db.from("custom_requests").update({ notified_at: null, notify_error: why }).eq("id", id);
    return answer(502);
  }
});
