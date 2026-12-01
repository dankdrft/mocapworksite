// Check the request email before anyone relies on it.
//
//    node supabase/functions/notify-request/notify.test.mjs
//
// Needs Node 22.6 or newer, which strips the types itself. This runs the real
// handler out of index.ts against a fake database and a fake mail service, so
// it tests what the function does with a request, not a copy of it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = path.join(os.tmpdir(), "notify_request_under_test.ts");

// --- fakes --------------------------------------------------------------
const env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "x", RESEND_API_KEY: "x", NOTIFY_TO: "staff@example.com" };
let handler = null;
globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => { handler = h; } };

const rows = [];
function fakeDb() {
  return {
    from() {
      let patch = null;
      const filters = [];
      const run = (single) => {
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        for (const r of hit) Object.assign(r, patch);
        return Promise.resolve({ data: single ? (hit[0] ? { ...hit[0] } : null) : null, error: null });
      };
      const q = {
        update(p) { patch = p; return q; },
        eq(c, v) { filters.push((r) => r[c] === v); return q; },
        is(c, v) { filters.push((r) => (r[c] ?? null) === v); return q; },
        select() { return q; },
        maybeSingle() { return run(true); },
        then(ok, bad) { return run(false).then(ok, bad); },
      };
      return q;
    },
  };
}
globalThis.__fakeCreateClient = fakeDb;

const sent = [];
let mailStatus = 200;
globalThis.fetch = async (url, init) => {
  sent.push({ url, ...JSON.parse(init.body), auth: init.headers.authorization });
  return new Response(mailStatus === 200 ? '{"id":"1"}' : '{"message":"nope"}', { status: mailStatus });
};

let src = fs.readFileSync(path.join(here, "index.ts"), "utf8");
src = src.replace(/^import \{ createClient \}.*$/m, "const createClient = globalThis.__fakeCreateClient;");
fs.writeFileSync(tmp, src);
const { compose } = await import("file://" + tmp.replace(/\\/g, "/"));

// --- helpers ------------------------------------------------------------
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const call = (body, method = "POST") =>
  handler(new Request("https://x/functions/v1/notify-request", method === "POST"
    ? { method, body: typeof body === "string" ? body : JSON.stringify(body) }
    : { method }));
const row = (n, extra = {}) => {
  const r = { id: uuid(n), name: "Jordan Rivera", email: "jordan@studio.com", project_type: "Film / TV",
    budget_range: "$5k to $20k", details: "Ten fight takes, two performers.\nNeed them by March.",
    handled_at: null, notified_at: null, notify_error: null, ...extra };
  rows.push(r);
  return r;
};

const checks = {};
const before = () => sent.length;

// not a request at all
checks["a GET is turned away"] = (await call(null, "GET")).status === 405;
checks["a body that is not JSON is turned away"] = (await call("hello")).status === 400;
checks["an id that is not a uuid is turned away"] = (await call({ id: "1 or 1=1" })).status === 400;
checks["...and none of those sent mail"] = sent.length === 0;

// the normal case
const a = row(1);
let res = await call({ id: a.id });
const m = sent[0];
checks["a new request is answered 200"] = res.status === 200;
checks["it sends exactly one email"] = sent.length === 1;
checks["to the NOTIFY_TO address only"] = JSON.stringify(m?.to) === '["staff@example.com"]';
checks["reply goes to the visitor"] = m?.reply_to === "jordan@studio.com";
checks["from Resend's test sender when NOTIFY_FROM is unset"] = /onboarding@resend\.dev/.test(m?.from ?? "");
checks["subject names them and the project type"] = m?.subject === "Custom capture request from Jordan Rivera: Film / TV";
checks["text carries every field"] = ["Jordan Rivera", "jordan@studio.com", "Film / TV", "$5k to $20k", "Ten fight takes, two performers.\nNeed them by March."]
  .every((s) => m?.text.includes(s));
checks["the row is marked as emailed"] = !!a.notified_at && a.notify_error === null;

// no repeats
let n = before();
res = await call({ id: a.id });
checks["the same request again sends nothing"] = res.status === 200 && sent.length === n;
res = await call({ id: uuid(999) });
checks["an id with no request sends nothing"] = res.status === 200 && sent.length === n;

// mail refused, then fixed
const b = row(2);
mailStatus = 422;
res = await call({ id: b.id });
checks["a refused mail answers 502"] = res.status === 502;
checks["...un-marks the row so it can go again"] = b.notified_at === null;
checks["...and says why on the row"] = /mail refused \(422\)/.test(b.notify_error ?? "");
mailStatus = 200;
n = before();
res = await call({ id: b.id });
checks["it goes on the next try and clears the error"] = res.status === 200 && sent.length === n + 1 && !!b.notified_at && b.notify_error === null;

// not set up
const c = row(3);
delete env.NOTIFY_TO;
n = before();
res = await call({ id: c.id });
checks["no NOTIFY_TO: nothing sent, and the row says so"] = res.status === 502 && sent.length === n && c.notify_error === "NOTIFY_TO is not set";
env.NOTIFY_TO = "staff@example.com";

env.NOTIFY_FROM = "MocapWork <requests@mocapwork.com>";
const d = row(4);
await call({ id: d.id });
checks["NOTIFY_FROM is used when set"] = sent.at(-1)?.from === "MocapWork <requests@mocapwork.com>";
delete env.NOTIFY_FROM;

// awkward input
const nasty = compose({ name: 'Eve <script>alert(1)</script>\r\nBcc: x@y.z', email: "eve@example.com",
  project_type: "", budget_range: "", details: 'Need "this" & <that>' });
checks["subject is one line, even with a newline in the name"] = !/[\r\n]/.test(nasty.subject);
checks["html escapes the name and details"] = !nasty.html.includes("<script>") && nasty.html.includes("&lt;script&gt;")
  && nasty.html.includes("&quot;this&quot; &amp; &lt;that&gt;");
checks["blank fields read as Not given"] = nasty.text.includes("Project type: Not given") && nasty.text.includes("Budget: Not given");
checks["no project type: subject has no trailing colon"] = !/:\s*$/.test(nasty.subject);
const blank = compose({ name: "Sam", email: "sam@example.com", project_type: "Other", budget_range: "", details: "   " });
checks["empty details say so"] = blank.text.includes("(They left this blank.)");
checks["html declares utf-8"] = /<meta charset="utf-8">/i.test(m?.html ?? "");
checks["html rows are balanced"] = ((m?.html ?? "").match(/<tr>/g) || []).length === ((m?.html ?? "").match(/<\/tr>/g) || []).length;
checks["no stray undefined or NaN"] = !/undefined|NaN/.test(sent.map((s) => s.subject + s.text + s.html).join(""));

let bad = 0;
for (const [what, ok] of Object.entries(checks)) {
  console.log(`  ${ok ? "pass" : "FAIL"}  ${what}`);
  if (!ok) bad++;
}
if (process.argv.includes("--html")) {
  const out = path.join(os.tmpdir(), "notify_request_preview.html");
  fs.writeFileSync(out, m.html);
  console.log(`\n  preview written to ${out}`);
}
console.log(`\n${bad} failure(s)`);
process.exit(bad ? 1 : 0);
