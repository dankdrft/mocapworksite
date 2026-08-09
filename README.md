# MocapWork — mocapwork.com

Pre-launch homepage for MocapWork, a premium motion-capture animation marketplace.

## Current state: Phase 1 (pre-launch)
This repo is the **static pre-launch page** — it captures a waitlist and custom-capture
requests. The storefront (catalog, accounts, cart, Stripe checkout, signed downloads) is
Phase 2: a Next.js + Supabase + Stripe build that will replace this page, deployed on Vercel.

The fake storefront elements (cart, live prices, "240 animations" grid, filters, sign-in)
were intentionally removed so we don't advertise a store that can't fulfill yet.

## Before it goes live: wire the forms
Both forms POST to `https://formspree.io/f/YOUR_FORM_ID` — replace `YOUR_FORM_ID` in
`index.html` (two places) with your real Formspree form id, OR swap the `action` for a
Supabase insert endpoint. Until then, submitting shows "Form endpoint not configured yet."

## Hosting
GitHub Pages, custom domain `mocapwork.com` (see `CNAME`).

- Apex `mocapwork.com` → GitHub Pages A records `185.199.108–111.153` (already in place at GoDaddy).
- `www.mocapwork.com` → CNAME to `<your-username>.github.io`.
- Delete the old `google-site-verification` TXT record at GoDaddy (former developer's Search Console).
- No email/MX configured — nothing to preserve.

## Files
```
index.html   pre-launch homepage
404.html     branded not-found page
CNAME        custom domain for GitHub Pages
```

## Design system
Shared with The Factory. Palette black/grey/white + single green accent (`--accent:#A3E635`).
Display Oswald (uppercase), body Inter, mono JetBrains Mono. Green corner-ticks, mono unit-code
rows, hairline borders. When porting to Next.js, carry these tokens over verbatim.
