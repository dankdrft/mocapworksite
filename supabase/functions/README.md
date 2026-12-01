# Store functions

Three edge functions. **None of this has been run.** There is no Postgres,
Deno or Stripe account wired to it, and no part of it has been deployed or
called. It is a sketch to argue with, not a thing to trust.

## Why there are server functions at all

The site is static on GitHub Pages and holds only the Supabase project URL and
the publishable key. That is fine for a waitlist form and for reading a list of
packs. It is not enough to sell anything, for two reasons:

- **A price the browser sends is a price the buyer picks.** Checkout reads
  prices out of the database on the server side. The browser says what is being
  bought and never what it costs.
- **A download the browser can mint is not a download you sold.** The FBX files
  sit in a private bucket. The service key that can sign a link lives only in
  these functions.

## How a sale runs

```
  store page  --POST packs/animations-->  checkout
                                            | reads prices from the database
                                            | writes a pending order + items
                                            | creates a Stripe session
              <--------- session url -------+
       buyer  -------> Stripe hosted page -------> pays
                                                     |
  Stripe  --POST signed event-->  stripe-webhook     |
                                    | checks the signature FIRST
                                    | marks the order paid
                                    | grant_order() flattens packs into
                                    |   one entitlement per file
                                    v
  buyer lands on /downloads/?order=<token>
              --POST token-->  download
                                 | files_for_token() -> what this token bought
                                 | signs one object, 15 minutes
                                 | logs who took what
```

## The order to wire it up

1. Run `supabase/store.sql` in the SQL editor. Check `select * from
   public.animations` comes back empty rather than erroring.
2. Upload the cleaned FBX files to the `library` bucket, named `<take id>.fbx`.
3. Seed the rows: `python tools/seed_store.py mocapworksite/preview/motions
   <cleaned folder> -o seed.sql`, then run `seed.sql`.
4. Build a pack by hand for now — insert a row in `packs`, then rows in
   `pack_items`. Check `select * from public.pack_pair_gaps` is empty before
   publishing it: a pack holding one half of a two-person recording is almost
   always a mistake.
5. Set the secrets, then deploy:

   ```
   supabase secrets set STRIPE_SECRET_KEY=sk_... STRIPE_WEBHOOK_SECRET=whsec_...                         RESEND_API_KEY=re_... RECEIPT_FROM="MocapWork <orders@mocapwork.com>"                         SITE_URL=https://mocapwork.com
   supabase functions deploy checkout
   supabase functions deploy stripe-webhook --no-verify-jwt
   supabase functions deploy download --no-verify-jwt
   supabase functions deploy resend-receipt --no-verify-jwt
   ```

   The two with `--no-verify-jwt` are authenticated by something other than a
   Supabase login: Stripe by its signature, the buyer by the order token.
   `checkout` keeps the default.
6. Point a Stripe endpoint at `stripe-webhook` for
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`
   and `charge.refunded`. Take the signing secret it gives you back to step 5.
7. Check the receipt reads right: `node supabase/functions/_shared/receipt.test.mjs`
   (add `--html` to write one out and open it).
8. Test with Stripe in test mode and a test card before any of it is published.
   Watch `receipts_outstanding` while you do: an empty view is the whole
   point of the exercise.

## What is missing before this could take money

- **The store page** and the `/downloads/` page. `checkout` already sends
  buyers to `/downloads/?order=<token>` and nothing is there.
- ~~A receipt email.~~ Done, in `_shared/receipt.ts`: the webhook sends it,
  and `resend-receipt` sends it again for anyone who lost it. It needs
  `RESEND_API_KEY` and `RECEIPT_FROM`, and a sending domain verified with
  whoever carries the mail. `receipts_outstanding` lists paid orders whose
  receipt never went -- that view is the one to watch, because a row in it is
  someone who has been charged and cannot reach what they bought.
- **Licence terms.** The site says "royalty-free" and nothing defines it.
- **A decision about single animations.** The schema allows it
  (`animations.price_cents`), the home page promises it ("from $1"), and
  nothing has been priced.

## Things I assumed and did not check

- `security_invoker` on a view needs Postgres 15 or newer.
- `Stripe.createSubtleCryptoProvider()` is the async signature check Deno
  needs; the synchronous one does not work there.
- Stripe retries a webhook that does not answer 2xx, so `grant_order` is
  written to be safe to run twice. That matters and is worth testing on
  purpose rather than hoping.
- The npm versions pinned in the imports are ones I believe exist. Check them.

# The contact form email: `notify-request`

Separate from the store. The home page's custom-capture form (the footer's
"Contact" link) saves a row in `custom_requests`. A trigger in
`supabase/site_forms.sql` then calls `notify-request` with the row's id, and it
emails the request to the address in `NOTIFY_TO`. Hitting reply answers the
visitor. If anything fails, the request is still saved and on the staff page,
and `notify_error` on the row says why.

To switch it on:

1. Make a Resend account at resend.com and create an API key. If the account
   is made with the address the mail should go to, it works at once from
   Resend's test sender. To send from mocapwork.com instead, verify the domain
   in Resend and set `NOTIFY_FROM` (below).
2. In Supabase, Edge Functions > Secrets, add `RESEND_API_KEY` and `NOTIFY_TO`
   (and `NOTIFY_FROM` if the domain is verified).
3. Deploy the function with JWT verification off: either
   `supabase functions deploy notify-request --no-verify-jwt`, or Edge
   Functions > Deploy a new function > Via editor, name it `notify-request`,
   paste `notify-request/index.ts`, and untick JWT verification.
4. Run `supabase/site_forms.sql` again in the SQL editor. It adds the two
   columns and the trigger, and is safe to rerun.
5. Send a test from the home page form.

Check it: `node supabase/functions/notify-request/notify.test.mjs` (add
`--html` to write the email out and open it).
