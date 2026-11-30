// Everything the staff page asks of the back end, in one place. There are two
// versions with the same methods: the real one (Supabase), and a pretend one
// with sample jobs so the page can be looked at before the project exists.
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config.js';

export const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

const RAW = 'raw-takes';
const CLEAN = 'cleaned-takes';

function safeName(name) {
  return String(name).split(/[\\/]/).pop().replace(/[^A-Za-z0-9 _.\-]/g, '_').slice(-120) || 'take.fbx';
}

function check({ data, error }) {
  if (error) throw new Error(error.message || String(error));
  return data;
}

/** The real service. */
export async function connect() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return {
    demo: false,
    async user() {
      const { data } = await db.auth.getSession();
      return data.session ? { email: data.session.user.email } : null;
    },
    async signIn(email, password) { check(await db.auth.signInWithPassword({ email, password })); },
    async signOut() { await db.auth.signOut(); },
    /** Only people on the staff list can read it, so seeing a row means being on it. */
    async isStaff() {
      const { data, error } = await db.from('staff').select('user_id').limit(1);
      return !error && data.length > 0;
    },
    async jobs() {
      return check(await db.from('cleaning_jobs').select('*').order('created_at', { ascending: false }).limit(100));
    },
    async queue(file, fields) {
      const id = crypto.randomUUID();
      const path = `${id}/${safeName(file.name)}`;
      check(await db.storage.from(RAW).upload(path, file, { contentType: 'application/octet-stream' }));
      check(await db.from('cleaning_jobs').insert({ id, original_name: file.name, raw_path: path, raw_bytes: file.size, ...fields }));
    },
    async requeue(job) { check(await db.from('cleaning_jobs').update({ status: 'queued', error: null }).eq('id', job.id)); },
    async setDelivered(job, on) {
      check(await db.from('cleaning_jobs').update({ delivered_at: on ? new Date().toISOString() : null }).eq('id', job.id));
    },
    async remove(job) {
      await db.storage.from(RAW).remove([job.raw_path]);
      const made = [job.cleaned_path, job.report_path].filter(Boolean);
      if (made.length) await db.storage.from(CLEAN).remove(made);
      check(await db.from('cleaning_jobs').delete().eq('id', job.id));
    },
    /** A download link for the cleaned take that stops working after `days`. */
    async link(job, days) {
      const name = job.cleaned_path.split('/').pop();
      return check(await db.storage.from(CLEAN).createSignedUrl(job.cleaned_path, days * 86400, { download: name })).signedUrl;
    },
    async report(job) { return (check(await db.storage.from(CLEAN).download(job.report_path))).text(); },
    // what the home page's two forms have collected
    async waitlist() {
      return check(await db.from('waitlist_signups').select('*').order('created_at', { ascending: false }).limit(2000));
    },
    async removeSignup(row) { check(await db.from('waitlist_signups').delete().eq('id', row.id)); },
    async requests() {
      return check(await db.from('custom_requests').select('*').order('created_at', { ascending: false }).limit(500));
    },
    async setHandled(row, on) {
      check(await db.from('custom_requests').update({ handled_at: on ? new Date().toISOString() : null }).eq('id', row.id));
    },
    async removeRequest(row) { check(await db.from('custom_requests').delete().eq('id', row.id)); },
  };
}

/** A pretend service with sample jobs. Nothing is saved or sent anywhere. */
export function demo() {
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const summary = { frames: 6416, fps: 120, duration_s: 53.47, verified: true, seconds: 2.2,
    glitches: { spike: 92, flip: 10, 'spike:fingers': 9, 'flip:fingers': 5, unrepaired: 3 },
    pose_change_cm: { mean: 0.241, p99: 1.384, max: 6.54 } };
  let jobs = [
    { id: 'demo-1', created_at: ago(4), original_name: 'hero_walk_03.fbx', customer_name: 'Jordan Rivera', customer_email: 'jordan@example.com',
      preset: 'standard', status: 'processing', note: '', raw_path: 'demo-1/hero_walk_03.fbx' },
    { id: 'demo-2', created_at: ago(38), original_name: 'fistpump01.fbx', customer_name: 'Jordan Rivera', customer_email: 'jordan@example.com',
      preset: 'standard', status: 'done', note: 'Rush', raw_path: 'demo-2/fistpump01.fbx', cleaned_path: 'demo-2/fistpump01_clean.fbx',
      report_path: 'demo-2/fistpump01.report.txt', summary },
    { id: 'demo-3', created_at: ago(190), original_name: 'crowd_idle_b.fbx', customer_name: 'Sam Okafor', customer_email: 'sam@example.com',
      preset: 'light', status: 'done', note: '', raw_path: 'demo-3/crowd_idle_b.fbx', cleaned_path: 'demo-3/crowd_idle_b_clean.fbx',
      report_path: 'demo-3/crowd_idle_b.report.txt', summary: { ...summary, frames: 3792, duration_s: 31.6, glitches: { spike: 7 } }, delivered_at: ago(120) },
    { id: 'demo-4', created_at: ago(400), original_name: 'export_ascii.fbx', customer_name: '', customer_email: '',
      preset: 'standard', status: 'failed', note: '', raw_path: 'demo-4/export_ascii.fbx', error: 'not a binary FBX file' },
  ];
  const find = (job) => jobs.find((j) => j.id === job.id);
  const run = (id) => {
    setTimeout(() => { const j = jobs.find((x) => x.id === id); if (j && j.status === 'queued') j.status = 'processing'; }, 2500);
    setTimeout(() => {
      const j = jobs.find((x) => x.id === id);
      if (!j || j.status !== 'processing') return;
      const stem = j.original_name.replace(/\.fbx$/i, '');
      Object.assign(j, { status: 'done', cleaned_path: `${id}/${stem}_clean.fbx`, report_path: `${id}/${stem}.report.txt`, summary });
    }, 7000);
  };
  let signups = [
    { id: 's1', created_at: ago(50), email: 'lena@example.com', source: 'home' },
    { id: 's2', created_at: ago(900), email: 'tech.art@example.com', source: 'home' },
    { id: 's3', created_at: ago(4000), email: 'jordan@example.com', source: 'home' },
  ];
  let requests = [
    { id: 'r1', created_at: ago(75), name: 'Priya Nair', email: 'priya@example.com', project_type: 'Game development', budget_range: '$1k – $5k',
      details: 'Twelve combat animations for a third-person character: light and heavy attacks, two dodges, hit reactions. Unreal 5, delivery in three weeks.' },
    { id: 'r2', created_at: ago(3000), name: 'Marcus Lee', email: 'marcus@example.com', project_type: 'Film / TV', budget_range: '',
      details: 'A two-minute dialogue scene for two performers.', handled_at: ago(2500) },
  ];
  let signedIn = false;
  return {
    demo: true,
    async waitlist() { return signups.map((s) => ({ ...s })); },
    async removeSignup(row) { signups = signups.filter((s) => s.id !== row.id); },
    async requests() { return requests.map((r) => ({ ...r })); },
    async setHandled(row, on) { requests.find((r) => r.id === row.id).handled_at = on ? new Date().toISOString() : null; },
    async removeRequest(row) { requests = requests.filter((r) => r.id !== row.id); },
    async user() { return signedIn ? { email: 'staff@example.com' } : null; },
    async signIn() { signedIn = true; },
    async signOut() { signedIn = false; },
    async isStaff() { return true; },
    async jobs() { return jobs.map((j) => ({ ...j })); },
    async queue(file, fields) {
      await new Promise((r) => setTimeout(r, 500));
      const id = `demo-${Date.now()}-${Math.round(Math.random() * 1e4)}`;
      jobs.unshift({ id, created_at: new Date().toISOString(), original_name: file.name, raw_path: `${id}/${safeName(file.name)}`, status: 'queued', ...fields });
      run(id);
    },
    async requeue(job) { Object.assign(find(job), { status: 'queued', error: null }); run(job.id); },
    async setDelivered(job, on) { find(job).delivered_at = on ? new Date().toISOString() : null; },
    async remove(job) { jobs = jobs.filter((j) => j.id !== job.id); },
    async link(job) { return `https://example.com/sample-link/${job.cleaned_path}`; },
    async report(job) {
      return `${job.original_name}  ->  ${job.cleaned_path.split('/').pop()}\n  Sample report. With the real service this is the cleaner's own summary:\n  frames, glitches repaired, foot slide before and after, and the moments worth a look.`;
    },
  };
}
