// Check the receipt reads right before a customer ever sees one.
//
//    node supabase/functions/_shared/receipt.test.mjs
//
// Needs Node 22.6 or newer, which strips the types itself. The function runs
// on Deno in production, so this shims the two Deno things `compose` touches
// and drops the npm: import, which only `sendReceipt` uses. It tests the real
// `compose` out of receipt.ts, not a copy of it.
//
// It caught a live one: the HTML had no charset, so "Thank you — your
// animations" arrived as "Thank you â€" your animations".
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = path.join(os.tmpdir(), "receipt_under_test.ts");

globalThis.Deno = { env: { get: (k) => ({ SITE_URL: "https://mocapwork.com" })[k] } };

let src = fs.readFileSync(path.join(here, "receipt.ts"), "utf8");
src = src.replace(/^import \{ createClient \}.*$/m, "");
src = src.replace(/db: ReturnType<typeof createClient>/, "db");
fs.writeFileSync(tmp, src);
const { compose } = await import(path.toNamespacedPath ? "file://" + tmp.replace(/\\/g, "/") : tmp);

const order = {
  token: "a".repeat(48),
  email: "buyer@example.com",
  amount_cents: 4900,
  currency: "usd",
  paid_at: new Date().toISOString(),
  lines: [
    { title: "Gallery pack", price_cents: 3900 },
    { title: 'Security arrest & "draw" <pair>', price_cents: 1000 },   // awkward on purpose
  ],
  files: 38,
};

const { subject, text, html } = compose(order);
const one = compose({ ...order, files: 1, lines: [order.lines[0]], amount_cents: 3900 });

const checks = {
  "total formatted as money": subject.includes("$49.00") && text.includes("$49.00"),
  "every line item present": order.lines.every((l) => text.includes(l.title)),
  "file count reads naturally": text.includes("38 files to download"),
  'one file reads "1 file", not "1 files"': one.text.includes("1 file to download"),
  "download link carries the token": text.includes("/downloads/?order=" + order.token),
  "html has the same link": html.includes("/downloads/?order=" + order.token),
  'html escapes a title with & < > "':
    html.includes("&amp;") && html.includes("&lt;pair&gt;") &&
    html.includes("&quot;draw&quot;") && !html.includes("<pair>"),
  "html declares utf-8, so an em dash survives": /<meta charset="utf-8">/i.test(html),
  "html rows are balanced":
    (html.match(/<tr>/g) || []).length === (html.match(/<\/tr>/g) || []).length,
  "no stray undefined or NaN": !/undefined|NaN/.test(text + html),
};

let bad = 0;
for (const [what, ok] of Object.entries(checks)) {
  console.log(`  ${ok ? "pass" : "FAIL"}  ${what}`);
  if (!ok) bad++;
}
if (process.argv.includes("--html")) {
  const out = path.join(os.tmpdir(), "receipt_preview.html");
  fs.writeFileSync(out, html);
  console.log(`\n  preview written to ${out}`);
}
console.log(`\n${bad} failure(s)`);
process.exit(bad ? 1 : 0);
