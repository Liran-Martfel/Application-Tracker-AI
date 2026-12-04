/* The site's stand-in for the Dashboard type's `dash` API: everything comes from one call to
   GET /api/private/data (the Worker proxies the Apps Script API), and writes go to /api/private/action. */
// links built from Sheet / Gmail data: only https and mailto, never javascript: or data:
window.safeHref = (u, fallback = '#') => (/^(https:|mailto:)/i.test(String(u || '').trim()) ? String(u).trim() : fallback);
// calm "back soon" banner (role=status), shown by any 503 maintenance answer; the next successful call hides it again
window.maintenanceOn = false;
const maintPaths = new Set();
function showMaint(msg) {
  window.maintenanceOn = true;
  const mk = () => {
    let b = document.getElementById('maint');
    if (!b) {
      b = document.createElement('div'); b.id = 'maint'; b.className = 'jt-maint'; b.setAttribute('role', 'status'); b.dir = 'rtl';
      const t = document.createElement('span'); t.className = 'jt-maint-text';
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'jt-secondary jt-maint-retry'; btn.textContent = 'לנסות שוב';
      btn.addEventListener('click', () => { btn.disabled = true; (window.dash ? window.dash.refresh() : Promise.resolve()).finally(() => { btn.disabled = false; }); });
      b.append(t, btn); document.body.prepend(b);
    }
    b.querySelector('.jt-maint-text').textContent = msg || 'האתר בשיפוצים קצרים, נחזור בקרוב';
    b.hidden = false;
  };
  if (document.body) mk(); else document.addEventListener('DOMContentLoaded', mk);
}
function hideMaint() { if (!window.maintenanceOn) return; window.maintenanceOn = false; const b = document.getElementById('maint'); if (b) b.hidden = true; }
window.SITE = (() => {
  async function api(path, opts) {
    const r = await fetch(path, { credentials: 'same-origin', ...opts });
    if (r.status === 401) { location.href = '/app'; throw new Error('unauthorized'); }
    const j = await r.json().catch(() => ({}));
    // the Worker answers 503 {error:'maintenance'} during a short server problem: a calm note with a retry button, not an error
    if (r.status === 503 || j.error === 'maintenance') { maintPaths.add(path.split('?')[0]); showMaint(j.message_he); throw Object.assign(new Error('maintenance'), { code: 'maintenance' }); }
    if (maintPaths.delete(path.split('?')[0]) && !maintPaths.size) hideMaint();
    if (!r.ok || j.ok === false) throw Object.assign(new Error(j.error || 'failed'), { code: j.error });
    return j;
  }
  const post = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return {
    api,
    action: (payload) => post('/api/private/action', payload),
    // Gemini through the Worker. history: [{role:'user'|'assistant', text}]; json: ask for a JSON answer.
    gen: (prompt, opts = {}) => post('/api/private/gen', { prompt, system: opts.system || '', history: opts.history || [], json: !!opts.json }).then((j) => j.text || ''),
    ME: { name: '{{NAME_HE}}', name_en: '{{NAME_EN}}', email: '{{EMAIL}}' },
  };
})();

window.dash = (() => {
  const state = {};            // id -> {status, data, refreshing}
  const calcs = {}, listeners = [];
  let scheduled = false, raw = null, inflight = null;
  const notify = () => { if (scheduled) return; scheduled = true; queueMicrotask(() => { scheduled = false; recompute(); listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } }); stamp(); }); };
  function recompute() {
    for (const [id, c] of Object.entries(calcs)) {
      const ins = c.inputs.map((i) => state[i] || { status: 'loading' });
      if (ins.every((s) => s.status === 'ok')) {
        try { state[id] = { status: 'ok', data: c.fn(...ins.map((s) => s.data || [])) || [] }; } catch (e) { console.error(id, e); state[id] = { status: 'error', data: [] }; }
      } else if (ins.some((s) => s.status === 'error')) state[id] = { status: 'error', data: [] };
      else state[id] = { status: 'loading', data: [] };
    }
  }
  function stamp() {
    const el = document.querySelector('.jt-updated'); if (!el) return;
    el.textContent = raw?.at ? 'הנתונים עודכנו לאחרונה ' + new Date(raw.at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '';
  }
  // Sheets hands booleans back as TRUE/FALSE text in some rows
  const bool = (v) => (v === 'TRUE' || v === 'true') ? true : (v === 'FALSE' || v === 'false') ? false : v;
  // one list for every number on the page: the company that is not part of the job search is left out everywhere, the same way
  const NOT_MINE = /{{BLOCKED_COMPANIES_REGEX}}/i;   // companies never shown (same as BLOCKED in Code.gs)
  const fix = (rows) => (Array.isArray(rows) ? rows : []).filter((r) => !NOT_MINE.test(JSON.stringify(r || {}))).map((r) => Object.fromEntries(Object.entries(r || {}).map(([k, v]) => [k, bool(v)])));
  const overrides = new Map();
  function patchRow(setId, id, fields) {
    const s = state[setId]; if (!s || !Array.isArray(s.data)) return null;
    const i = s.data.findIndex((r) => r.id === id); if (i < 0) return null;
    const prev = {}; Object.keys(fields).forEach((k) => { prev[k] = s.data[i][k]; });
    s.data[i] = { ...s.data[i], ...fields }; return prev;
  }
  const SETS = ['applications', 'events', 'prep', 'job_leads', 'mails', 'jobs', 'gmail_unread', 'gmail_sent'];
  function apply(d) {
    raw = d;
    ['applications', 'events', 'prep', 'job_leads', 'mails', 'jobs'].forEach((id) => { state[id] = { status: 'ok', data: fix(d[id]), refreshing: false }; });
    const live = d.live || {};
    const liveStatus = live.error ? 'error' : 'ok';
    state.gmail_unread = { status: liveStatus, refreshing: false, data: (live.unread || []).map((t) => ({ msg_id: '', thread_id: t, date: '', unread: true, sent: false, to: [] })) };
    state.gmail_sent = { status: liveStatus, refreshing: false, data: (live.sent || []).map((m) => ({ msg_id: '', thread_id: m.thread_id, date: m.date || '', unread: false, sent: true, to: m.to || [] })) };
    overrides.forEach((o) => patchRow(o.setId, o.id, o.fields));
    notify();
  }
  function load(fresh) {
    if (inflight) return inflight;
    SETS.forEach((id) => { if (state[id]?.status === 'ok') state[id] = { ...state[id], refreshing: true }; else state[id] = { status: 'loading', data: [] }; });
    notify();
    inflight = window.SITE.api('/api/private/data' + (fresh ? '?fresh=1' : ''))
      .then(apply)
      .catch((e) => { console.error('data', e); SETS.forEach((id) => { state[id] = state[id]?.data?.length ? { ...state[id], refreshing: false } : { status: 'error', data: [] }; }); notify(); })
      .finally(() => { inflight = null; });
    return inflight;
  }
  queueMicrotask(() => load(false));
  return {
    loader: () => {},
    calc: (id, o) => { calcs[id] = { inputs: o.inputs || [], fn: o.fn }; },
    data: (id) => state[id] || { status: 'loading', data: [] },
    raw: () => raw,
    onData: (f) => { listeners.push(f); queueMicrotask(f); },
    // a refresh asked while another load is in flight waits for it, then reads again (never hands back the older answer)
    refresh: () => (inflight ? inflight.then(() => load(true)) : load(true)),
    // optimistic local edit of one row: kept on top of every server read until settle() (so a load that was already
    // in flight cannot bring the old state back); settle(.., false) restores the previous values
    patch: (setId, id, fields) => {
      const o = { setId, id, fields, prev: patchRow(setId, id, fields) };
      if (!o.prev) return false;
      overrides.set(setId + '|' + id, o); notify(); return true;
    },
    settle: (setId, id, ok) => {
      const o = overrides.get(setId + '|' + id); if (!o) return;
      overrides.delete(setId + '|' + id);
      if (!ok) patchRow(setId, id, o.prev);
      notify();
    },
    colors: ['var(--jt-c0)', 'var(--jt-c1)', 'var(--jt-c2)', 'var(--jt-c3)', 'var(--jt-c4)']
  };
})();
