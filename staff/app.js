// The staff page: queue a customer's takes for cleaning, watch them finish,
// and hand the customer a download link.
import { configured, connect, demo } from './api.js';
import { LINK_DAYS } from './config.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const VIEWS = ['setup', 'signin', 'denied', 'app'];
const show = (name) => VIEWS.forEach((v) => { $(`v-${v}`).hidden = v !== name; });

let api = null;
let chosen = [];            // files waiting to be queued
let timer = null;
const armed = new Set();    // jobs whose Delete has been pressed once

const STATUS = { queued: 'Waiting', processing: 'Cleaning', done: 'Ready', failed: 'Failed' };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function ago(iso) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function describe(job) {
  if (job.status === 'failed') return job.error || 'The cleaner could not process this take.';
  if (job.status === 'queued') return 'Waiting for the studio PC to pick it up.';
  if (job.status === 'processing') return 'Being cleaned now.';
  const s = job.summary || {};
  const g = s.glitches || {};
  const repaired = Object.entries(g).filter(([k]) => !k.startsWith('unrepaired')).reduce((n, [, v]) => n + v, 0);
  const parts = [];
  if (s.frames) parts.push(`${s.frames} frames`);
  if (s.duration_s) parts.push(`${s.duration_s} s`);
  parts.push(`${repaired} glitches repaired`);
  if (g.unrepaired) parts.push(`${g.unrepaired} flagged for a look`);
  if (s.pose_change_cm && s.pose_change_cm.mean != null) parts.push(`moved ${s.pose_change_cm.mean} cm on average`);
  return parts.join(' · ');
}

function flash(node, text, bad = false) {
  node.textContent = text;
  node.classList.toggle('bad', bad);
}

// ---------------------------------------------------------------------------
// the list of jobs
// ---------------------------------------------------------------------------
function action(label, fn, cls = '') {
  const b = el('button', `sbtn ${cls}`.trim(), label);
  b.type = 'button';
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await fn(b); } catch (e) { flash($('listmsg'), e.message, true); }
    b.disabled = false;
  });
  return b;
}

function jobCard(job) {
  const card = el('article', `job ${job.status}`);
  const top = el('div', 'top');
  top.append(el('span', `st ${job.status}`, STATUS[job.status] || job.status), el('span', 'name', job.original_name));
  if (job.delivered_at) top.append(el('span', 'tag', 'Delivered'));
  const who = [job.customer_name, job.customer_email].filter(Boolean).join(' · ') || 'No customer given';
  const meta = el('div', 'meta', `${who} · ${job.preset} · ${ago(job.created_at)}`);
  const sum = el('div', 'sum', describe(job));
  const note = job.note ? el('div', 'note', `Note: ${job.note}`) : null;
  const acts = el('div', 'acts');
  const msg = el('span', 'actmsg');

  if (job.status === 'done') {
    acts.append(action('Copy download link', async () => {
      const url = await api.link(job, LINK_DAYS);
      try {
        await navigator.clipboard.writeText(url);
        flash(msg, `Copied. The link works for ${LINK_DAYS} days.`);
      } catch (e) {
        // the browser would not let the page use the clipboard: show the link to copy by hand
        const box = el('input', 'tin');
        box.readOnly = true;
        box.value = url;
        msg.textContent = `Copy this link (it works for ${LINK_DAYS} days): `;
        msg.append(box);
        box.select();
      }
    }, 'pri'));
    const mail = action('Email the customer', async () => {
      const url = await api.link(job, LINK_DAYS);
      const body = `Hi${job.customer_name ? ` ${job.customer_name.split(' ')[0]}` : ''},\n\n`
        + `Your cleaned motion capture take is ready: ${job.cleaned_path.split('/').pop()}\n\n`
        + `Download it here (the link works for ${LINK_DAYS} days):\n${url}\n\nMocapWork`;
      location.href = `mailto:${encodeURIComponent(job.customer_email)}?subject=${encodeURIComponent('Your cleaned mocap take is ready')}&body=${encodeURIComponent(body)}`;
    });
    if (!job.customer_email) { mail.disabled = true; mail.title = 'No email address was given for this job'; }
    acts.append(mail);
    acts.append(action('Report', async () => {
      $('sheet-title').textContent = job.original_name;
      $('sheet-text').textContent = await api.report(job);
      $('sheet').hidden = false;
    }));
    acts.append(action(job.delivered_at ? 'Not delivered' : 'Mark delivered', async () => {
      await api.setDelivered(job, !job.delivered_at);
      await refresh();
    }));
  }
  if (job.status === 'failed' || job.status === 'done') {
    acts.append(action(job.status === 'failed' ? 'Try again' : 'Clean again', async () => { await api.requeue(job); await refresh(); }));
  }
  acts.append(action(armed.has(job.id) ? 'Really delete?' : 'Delete', async () => {
    if (!armed.has(job.id)) {
      armed.add(job.id);
      setTimeout(() => { armed.delete(job.id); render(lastJobs); }, 4000);
      render(lastJobs);
      return;
    }
    armed.delete(job.id);
    await api.remove(job);
    await refresh();
  }, armed.has(job.id) ? 'danger' : 'quiet'));
  acts.append(msg);
  card.append(top, meta, sum);
  if (note) card.append(note);
  card.append(acts);
  return card;
}

let lastJobs = [];
function render(jobs) {
  lastJobs = jobs;
  const list = $('jobs');
  list.textContent = '';
  const open = jobs.filter((j) => j.status === 'queued' || j.status === 'processing').length;
  $('count').textContent = jobs.length ? `${jobs.length} jobs · ${open} in progress` : 'No jobs yet';
  if (!jobs.length) list.append(el('p', 'empty', 'Queue a take on the left and it will appear here.'));
  for (const j of jobs) list.append(jobCard(j));
}

async function refresh() {
  try {
    render(await api.jobs());
    flash($('listmsg'), '');
  } catch (e) {
    flash($('listmsg'), `Could not load the jobs: ${e.message}`, true);
  }
}

// ---------------------------------------------------------------------------
// what the home page's forms have collected
// ---------------------------------------------------------------------------
let inbox = { signups: [], requests: [] };

/** A Delete button that asks once more before it deletes. */
function twoStep(key, run) {
  return action(armed.has(key) ? 'Really delete?' : 'Delete', async () => {
    if (!armed.has(key)) {
      armed.add(key);
      setTimeout(() => { armed.delete(key); paintInbox(); }, 4000);
      paintInbox();
      return;
    }
    armed.delete(key);
    await run();
    await refreshInbox();
  }, armed.has(key) ? 'danger' : 'quiet');
}

function paintInbox() {
  const { signups, requests } = inbox;
  const open = requests.filter((r) => !r.handled_at).length;
  $('n-waitlist').textContent = signups.length ? String(signups.length) : '';
  $('n-requests').textContent = open ? String(open) : '';
  $('waitlist-title').textContent = signups.length === 1 ? '1 person on the waitlist' : `${signups.length} people on the waitlist`;
  $('requests-title').textContent = requests.length ? `${requests.length} custom requests · ${open} to answer` : 'Custom requests';
  $('copy-emails').disabled = !signups.length;

  const sl = $('signups');
  sl.textContent = '';
  if (!signups.length) sl.append(el('p', 'empty', 'Nobody has joined yet. Sign-ups from the home page appear here.'));
  for (const s of signups) {
    const row = el('div', 'row');
    row.append(el('span', 'who', s.email), el('span', 'when', ago(s.created_at)), twoStep(`s:${s.id}`, () => api.removeSignup(s)));
    sl.append(row);
  }

  const rl = $('requests');
  rl.textContent = '';
  if (!requests.length) rl.append(el('p', 'empty', 'No requests yet. Requests sent from the home page appear here.'));
  for (const r of requests) {
    const card = el('article', `job req${r.handled_at ? ' handled' : ''}`);
    const top = el('div', 'top');
    top.append(el('span', r.handled_at ? 'st' : 'st done', r.handled_at ? 'Answered' : 'New'), el('span', 'name', r.name));
    const mail = el('a', 'mail', r.email);
    mail.href = `mailto:${encodeURIComponent(r.email)}?subject=${encodeURIComponent('Your custom motion capture request')}`;
    const meta = el('div', 'meta');
    const facts = [r.project_type, r.budget_range].filter(Boolean).join(' · ') || 'No project type given';
    meta.append(mail, document.createTextNode(` · ${facts} · ${ago(r.created_at)}`));
    const acts = el('div', 'acts');
    acts.append(action(r.handled_at ? 'Mark as new' : 'Mark answered', async () => {
      await api.setHandled(r, !r.handled_at);
      await refreshInbox();
    }, r.handled_at ? '' : 'pri'));
    acts.append(twoStep(`r:${r.id}`, () => api.removeRequest(r)));
    card.append(top, meta, el('div', 'details', r.details || 'No details given.'), acts);
    rl.append(card);
  }
}

async function refreshInbox() {
  try {
    const [signups, requests] = await Promise.all([api.waitlist(), api.requests()]);
    inbox = { signups, requests };
    paintInbox();
    flash($('waitlist-msg'), '');
    flash($('requests-msg'), '');
  } catch (e) {
    flash($('waitlist-msg'), `Could not load the waitlist: ${e.message}`, true);
    flash($('requests-msg'), `Could not load the requests: ${e.message}`, true);
  }
}

function showTab(name) {
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('on', b.dataset.tab === name);
  for (const t of ['jobs', 'waitlist', 'requests']) $(`tab-${t}`).hidden = t !== name;
  if (name !== 'jobs') refreshInbox();
}

function wireInbox() {
  for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => showTab(b.dataset.tab));
  $('copy-emails').addEventListener('click', async () => {
    const all = inbox.signups.map((s) => s.email).join('\n');
    try {
      await navigator.clipboard.writeText(all);
      flash($('waitlist-msg'), `Copied ${inbox.signups.length} email addresses, one per line.`);
    } catch (e) {
      flash($('waitlist-msg'), 'The browser would not allow copying. Select the addresses below and copy them by hand.', true);
    }
  });
}

// ---------------------------------------------------------------------------
// a new job
// ---------------------------------------------------------------------------
function paintFiles() {
  const box = $('files');
  box.textContent = '';
  chosen.forEach((f, i) => {
    const row = el('div', 'file');
    row.append(el('span', '', f.name), el('span', 'size', `${(f.size / 1048576).toFixed(1)} MB`));
    const x = el('button', 'x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', `Remove ${f.name}`);
    x.addEventListener('click', () => { chosen.splice(i, 1); paintFiles(); });
    row.append(x);
    box.append(row);
  });
  $('send').textContent = chosen.length > 1 ? `Queue ${chosen.length} takes` : 'Queue take';
  $('send').disabled = !chosen.length;
}

function addFiles(files) {
  const fbx = [...files].filter((f) => /\.fbx$/i.test(f.name));
  if (fbx.length < files.length) flash($('formmsg'), 'Only FBX files can be cleaned; the others were left out.', true);
  else flash($('formmsg'), '');
  chosen.push(...fbx);
  paintFiles();
}

function wireForm() {
  const drop = $('drop');
  drop.addEventListener('click', () => $('file').click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
  $('file').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  const over = (on) => (e) => { e.preventDefault(); drop.classList.toggle('over', on); };
  drop.addEventListener('dragenter', over(true));
  drop.addEventListener('dragover', over(true));
  drop.addEventListener('dragleave', over(false));
  drop.addEventListener('drop', (e) => { over(false)(e); addFiles(e.dataTransfer.files); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  $('newjob').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!chosen.length) return;
    const fields = {
      customer_name: $('cname').value.trim(), customer_email: $('cemail').value.trim(),
      note: $('note').value.trim(), preset: $('preset').value,
    };
    $('send').disabled = true;
    const todo = chosen.slice();
    let done = 0;
    try {
      for (const f of todo) {
        flash($('formmsg'), `Sending ${done + 1} of ${todo.length}: ${f.name}`);
        await api.queue(f, fields);
        chosen = chosen.filter((c) => c !== f);
        done += 1;
        paintFiles();
      }
      flash($('formmsg'), done > 1 ? `${done} takes queued.` : 'Take queued.');
      $('note').value = '';
    } catch (err) {
      flash($('formmsg'), `Stopped after ${done} of ${todo.length}: ${err.message}`, true);
    }
    paintFiles();
    await refresh();
  });
  paintFiles();
}

// ---------------------------------------------------------------------------
// signing in
// ---------------------------------------------------------------------------
async function enter() {
  const user = await api.user();
  $('who').textContent = user ? user.email : '';
  $('signout').hidden = !user;
  clearInterval(timer);
  if (!user) return show('signin');
  if (!(await api.isStaff())) return show('denied');
  show('app');
  await Promise.all([refresh(), refreshInbox()]);
  let ticks = 0;
  timer = setInterval(() => {
    if (document.hidden) return;
    refresh();
    ticks += 1;
    if (ticks % 6 === 0) refreshInbox();          // the forms' inbox every half minute
  }, 5000);
}

async function start() {
  $('signin').addEventListener('submit', async (e) => {
    e.preventDefault();
    flash($('signmsg'), 'Signing in…');
    try {
      await api.signIn($('email').value.trim(), $('password').value);
      $('password').value = '';
      flash($('signmsg'), '');
      await enter();
    } catch (err) {
      flash($('signmsg'), err.message, true);
    }
  });
  const out = async () => { await api.signOut(); await enter(); };
  $('signout').addEventListener('click', out);
  $('signout2').addEventListener('click', out);
  $('sheet-close').addEventListener('click', () => { $('sheet').hidden = true; });
  $('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) $('sheet').hidden = true; });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('sheet').hidden = true; });
  wireForm();
  wireInbox();

  if (params.has('demo')) api = demo();
  else if (!configured) return show('setup');
  else api = await connect();
  $('demo-note').hidden = !api.demo;
  if (api.demo && !params.has('signin')) await api.signIn();
  await enter();
}

start().catch((e) => {
  show('setup');
  flash($('setupmsg'), `The page could not start: ${e.message}`, true);
});
