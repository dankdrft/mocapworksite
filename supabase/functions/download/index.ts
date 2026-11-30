// Turn an order token into links the buyer can actually use.
//
// A sketch. Nothing calls this yet.
//
// This is the only door to the FBX files. The bucket is private, the site
// holds no service key, and the preview deliberately is not the product, so
// everything rests on this function refusing to be talked into anything.
//
// It will not take an animation id on trust. Asking for a file is asking
// whether *this token* was granted *that file*, and the answer comes from the
// database, not from the request. A token for a one-clip order cannot widen
// itself into the library by naming other ids.
//
// Deploy:  supabase functions deploy download --no-verify-jwt
//          (buyers have no Supabase login; the token is what identifies them)
import { createClient } from "npm:@supabase/supabase-js@2.45.0";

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
const LINK_SECONDS = 15 * 60;        // long enough to click, short enough not to pass around

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let ask: { token?: string; animation?: string };
  try {
    ask = await req.json();
  } catch {
    return json({ error: "expected JSON" }, 400);
  }

  const token = (ask.token ?? "").trim();
  // the token is 48 hex characters; anything else is not worth a database trip
  if (!/^[0-9a-f]{48}$/.test(token)) return json({ error: "not a valid order" }, 400);

  // What this token may have. The function behind it is security definer and
  // checks the order is paid, so a refunded or pending order yields nothing.
  const { data: allowed, error } = await db.rpc("files_for_token", { p_token: token });
  if (error) return json({ error: error.message }, 500);
  if (!allowed?.length) return json({ error: "not a valid order" }, 404);

  // ---- listing what was bought -------------------------------------------
  if (!ask.animation) {
    return json({
      files: allowed.map((a: { animation_id: string; title: string }) => ({
        id: a.animation_id,
        title: a.title,
      })),
    });
  }

  // ---- one file, if and only if this token was granted it ----------------
  const file = allowed.find(
    (a: { animation_id: string }) => a.animation_id === ask.animation,
  ) as { order_id: string; animation_id: string; fbx_path: string } | undefined;
  if (!file) return json({ error: "not part of this order" }, 403);

  const { data: signed, error: signError } = await db.storage
    .from("library")
    .createSignedUrl(file.fbx_path, LINK_SECONDS, {
      download: `${file.animation_id}.fbx`,
    });
  if (signError) return json({ error: signError.message }, 500);

  // worth knowing who took what, both for support and for spotting a token
  // that has been passed around
  await db.from("downloads").insert({
    order_id: file.order_id,
    animation_id: file.animation_id,
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  });

  return json({ url: signed.signedUrl, expires_in: LINK_SECONDS });
});
