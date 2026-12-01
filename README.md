# MocapWork — mocapwork.com

The website for MocapWork, a marketplace of studio-captured motion capture animation.

## What is here

The site is static: plain HTML, CSS and JavaScript, with no build step.

- **Home page** (`index.html`): pre-launch page. The figure behind the headline plays a real capture live, and a small window changes which one. The waitlist and custom-capture forms save to Supabase, and each custom request is also emailed to staff once `supabase/functions/notify-request` is set up (steps in `supabase/functions/README.md`).
- **Live preview** (`preview/`): visitors load their own rigged character and watch MocapWork animations on it. It plays reduced "preview-grade" motion, never the product files, and has no export.
- **Staff page** (`staff/`): sign-in only. Staff queue a customer's takes for cleaning, send download links, and read the waitlist and custom requests.

The storefront (catalogue, accounts, checkout, downloads) is not built yet.

## Files

```
index.html            home page
404.html              not-found page
assets/site.css       the whole look: colours, type, buttons, cards, forms
assets/forms.js       the home page's two forms
assets/supabase-public.js   the Supabase project's address and public key
preview/              live preview: engine, 3D stage, hero, mannequin, preview motions
staff/                staff page
supabase/             database setup, run once in the Supabase SQL editor
CNAME                 custom domain for GitHub Pages
_config.yml           keeps this README, supabase/ and test files off the website
```

## Back end

One Supabase project holds the staff list, the cleaning jobs and their files, the waitlist and the custom requests. The rules in `supabase/` decide who can do what: a visitor can only add a waitlist entry or a request, and only people on the staff list can read anything.

The website carries only the project's address and its publishable key, which are public by design. The secret key is never in this repository. It lives on the studio PC that runs the cleaning worker.

## Hosting

GitHub Pages from the `main` branch, custom domain `mocapwork.com` (see `CNAME`). Pushing to `main` publishes.

## Look

Black, a single lime accent (`#A3E635`), hairline borders and square corners everywhere. Headlines are Archivo set wide and bold, body text is Inter, labels are JetBrains Mono capitals. Change the look in `assets/site.css`.
