// The home page's two forms: the waitlist and the custom-capture request.
// Each saves one row in the site's Supabase project. A visitor can only add a
// row; reading what has come in is for staff (see the staff page).
import { SUPABASE_KEY, SUPABASE_URL } from './supabase-public.js';

async function save(table, row) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(row),
  });
  if (res.ok) return 'saved';
  if (res.status === 409) return 'duplicate';       // this email is already on the waitlist
  throw new Error(`The form could not be saved (${res.status}).`);
}

function wire(formId, msgId, build, text) {
  const form = document.getElementById(formId);
  const msg = document.getElementById(msgId);
  if (!form || !msg) return;
  const say = (cls, t) => { msg.className = `form-msg ${cls}`.trim(); msg.textContent = t; };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    // a field people cannot see: only a bot fills it in. Pretend it worked and send nothing.
    if (data.get('company')) { form.reset(); say('ok', text.saved); return; }
    const btn = form.querySelector('button[type=submit]');
    if (btn) btn.disabled = true;
    say('', 'Sending…');
    try {
      const outcome = await save(build.table, build.row(data));
      form.reset();
      say('ok', outcome === 'duplicate' ? text.duplicate : text.saved);
    } catch (err) {
      say('err', 'Something went wrong — please try again.');
    }
    if (btn) btn.disabled = false;
  });
}

const clean = (v, max) => String(v || '').trim().slice(0, max);

wire('waitlist-form', 'waitlist-msg', {
  table: 'waitlist_signups',
  row: (d) => ({ email: clean(d.get('email'), 254), source: 'home' }),
}, {
  saved: 'You’re on the list — we’ll email you at launch.',
  duplicate: 'You’re already on the list — we’ll email you at launch.',
});

wire('custom-form', 'custom-msg', {
  table: 'custom_requests',
  row: (d) => ({
    name: clean(d.get('name'), 120), email: clean(d.get('email'), 254),
    project_type: clean(d.get('project_type'), 60), budget_range: clean(d.get('budget_range'), 60),
    details: clean(d.get('details'), 5000),
  }),
}, {
  saved: 'Request received — we’ll be in touch shortly.',
  duplicate: 'Request received — we’ll be in touch shortly.',
});
