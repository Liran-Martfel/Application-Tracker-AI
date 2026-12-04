/**
 * Api.gs — the website's data API (second file in the "Job Feed" project, next to Code.gs).
 * Uses SHEET_ID, LABEL and STRIP_PHONES from Code.gs.
 * Deployed as a Web app (Execute as: me, Who has access: Anyone). Every call needs the secret token.
 * Never sends email: create_draft only makes a Gmail draft.
 */
const API_TZ = 'Asia/Jerusalem';
const API_TABS = {
  applications: { name: 'הגשות', cols: ['id', 'company', 'role', 'job_id', 'channel', 'applied', 'status', 'last_update', 'next_step', 'note', 'link', 'thread_id', 'level', 'origin', 'cv_version', 'followup_after', 'followup_draft', 'followup_sent', 'direct_contact', 'direct_contact_note', 'relevant', 'cv_link', 'followup_thread'] },
  events: { name: 'אירועים', cols: ['id', 'date', 'company', 'role', 'kind', 'text', 'link', 'action', 'mail_state', 'thread_id', 'msg_id'] },
  prep: { name: 'הכנה', cols: ['id', 'app_id', 'company', 'role', 'created', 'stage', 'about', 'questions', 'todo', 'link', 'thread_id'] },
  job_leads: { name: 'משרות מומלצות', cols: ['id', 'company', 'role', 'seen', 'fit', 'why', 'origin', 'location', 'status', 'about', 'role_desc', 'link', 'mail_link', 'source'] },
  mails: { name: 'מיילים' },
  jobs: { name: 'משרות' }
};
const API_STATUSES = ['הוגש', 'בתהליך', 'ראיון', 'הצעה', 'נדחה'];
const API_KINDS = ['הגשה', 'פנייה', 'תגובה', 'התקדמות', 'ראיון', 'הצעה', 'דחייה'];

/** Run once: creates the secret token in Script Properties (it is never written to the log). */
function setupApi() {
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('API_TOKEN', token);
  ensureTabs_();
  console.log('API_TOKEN saved in Project Settings → Script Properties (not shown here).');
  return true;
}

// ---------- helpers ----------
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function authed_(token) {
  const real = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!real || !token || String(token).length !== real.length) return false;
  let diff = 0;
  for (let i = 0; i < real.length; i++) diff |= real.charCodeAt(i) ^ String(token).charCodeAt(i);
  return diff === 0;
}
function today_() { return Utilities.formatDate(new Date(), API_TZ, 'yyyy-MM-dd'); }
function cell_(v, key) {
  if (v instanceof Date) {
    const hm = Utilities.formatDate(v, API_TZ, 'HH:mm');
    return Utilities.formatDate(v, API_TZ, hm === '00:00' ? 'yyyy-MM-dd' : 'yyyy-MM-dd HH:mm');
  }
  if (v === true || v === false) return v;
  return v == null ? '' : String(v);
}
function clean_(v) { return STRIP_PHONES(String(v == null ? '' : v)).slice(0, 2000); }
/**
 * A value as the Sheet should store it: a string that starts like a formula (= + - @, a tab or a line break) gets a
 * leading ' so the Sheet keeps it as text. Mail subjects, LinkedIn titles and model answers can't become formulas
 * (=IMPORTXML(…), =HYPERLINK(…)) that run in the owner's Sheet. Numbers, dates and booleans are left as they are;
 * the ' is not part of the value the Sheet returns.
 */
function safeCell_(v) { return typeof v === 'string' && /^[=+\-@\t\r\n]/.test(v) ? "'" + v : v; }
function sheetOf_(tab) { return SpreadsheetApp.openById(SHEET_ID).getSheetByName(tab); }
function ensureTabs_() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  Object.keys(API_TABS).forEach((k) => {
    const t = API_TABS[k];
    if (!t.cols) return;
    let sh = ss.getSheetByName(t.name);
    if (!sh) { sh = ss.insertSheet(t.name); sh.getRange(1, 1, 1, t.cols.length).setValues([t.cols]); sh.setFrozenRows(1); sh.setRightToLeft(true); }
  });
  if (!ss.getSheetByName('קורות חיים')) { const sh = ss.insertSheet('קורות חיים'); sh.getRange(1, 1, 1, 2).setValues([['key', 'value']]); sh.setRightToLeft(true); }
}
function readTab_(tab) {
  const sh = sheetOf_(tab);
  if (!sh || sh.getLastRow() < 2) return [];
  const [head, ...rows] = sh.getDataRange().getValues();
  return rows.filter((r) => r.some((c) => c !== '' && c != null))
    .map((r) => { const o = {}; head.forEach((k, i) => { if (k) o[k] = cell_(r[i], k); }); return o; });
}
function header_(sh) { return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String); }
function findRow_(sh, id) {
  const n = sh.getLastRow();
  if (n < 2) return -1;
  const ids = sh.getRange(2, 1, n - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}
function appendRow_(tab, obj) {
  const sh = sheetOf_(tab);
  const head = header_(sh);
  sh.appendRow(head.map((k) => safeCell_(obj[k] == null ? '' : obj[k])));
}
function updateRow_(tab, id, patch) {
  const sh = sheetOf_(tab);
  const row = findRow_(sh, id);
  if (row < 0) return false;
  const head = header_(sh);
  // only the patched cells are written: writing the whole row back moved every untouched date by a day
  // (the Sheet's time zone and the script's differ), and it re-wrote cells nobody asked to change
  head.forEach((k, i) => { if (Object.prototype.hasOwnProperty.call(patch, k)) sh.getRange(row, i + 1).setValues([[safeCell_(patch[k])]]); });
  return true;
}
function slug_(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9֐-׿]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';
}
function plusDays_(d, n) { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return Utilities.formatDate(x, API_TZ, 'yyyy-MM-dd'); }

// ---------- live Gmail state (ids, dates and recipients only — no bodies) ----------
function live_() {
  const out = { unread: [], sent: [] };
  try {
    GmailApp.search(`label:"${LABEL}" is:unread newer_than:60d`, 0, 100).forEach((th) => out.unread.push(th.getId()));
    GmailApp.search('in:sent newer_than:60d', 0, 100).forEach((th) => {
      const me = String(Session.getActiveUser().getEmail() || '').toLowerCase();
      const m = th.getMessages().filter((x) => senderEmail_(x.getFrom()) === me).pop();   // the address, never the display name
      if (!m) return;
      out.sent.push({
        thread_id: th.getId(),
        date: Utilities.formatDate(m.getDate(), API_TZ, "yyyy-MM-dd'T'HH:mm:ss"),
        to: addresses_(m.getTo())
      });
    });
  } catch (e) { out.error = String(e && e.message || e); }
  return out;
}

// ---------- GET: closed. The token must never travel in a URL (URLs end up in logs); reads come by POST ----------
function doGet(e) {
  return json_({ ok: false, error: 'use POST' });
}

// ---------- everything the site needs (POST, action "data") ----------
function data_() {
  const cvRows = readTab_('קורות חיים');
  const cv = {}; cvRows.forEach((r) => { cv[r.key] = r.value; });
  const st = readTab_('סטטוס')[0] || {};
  return json_({
    ok: true,
    applications: readTab_(API_TABS.applications.name),
    events: readTab_(API_TABS.events.name),
    prep: readTab_(API_TABS.prep.name),
    job_leads: readTab_(API_TABS.job_leads.name),
    mails: readTab_(API_TABS.mails.name),
    jobs: readTab_(API_TABS.jobs.name),
    status: st,
    cv: { text_en: cv.text_en || '', text_he: cv.text_he || '' },
    profile: profileRows_(),   // the "פרופיל" tab as written (Shared.gs); the site's public chat uses only rows with public = TRUE
    live: live_(),
    interviews: typeof interviewDates_ === 'function' ? interviewDates_() : [],   // Push.gs: for Nika's "new interview date" alert
    code_version: CODE_VERSION,   // Shared.gs: the site checks it against its own
    at: new Date().toISOString()
  });
}

// ---------- reads for the site: the calendar (Nika) and today's Gemini use (the dashboard meter) ----------
/** The next `days` (1-14, default 7) days of the default calendar. Read only; phone numbers are stripped from the text. */
function calendarEvents_(body) {
  const days = Math.min(14, Math.max(1, Math.floor(Number(body && body.days)) || 7));
  const from = new Date(), to = new Date(from.getTime() + days * 864e5);
  const iso = (d) => (d && d.toISOString ? d.toISOString() : '');
  const noPhone = (t) => String(t || '').replace(/\+?\d[\d\s\-().]{7,}\d/g, '').replace(/\s+/g, ' ').trim();
  const events = CalendarApp.getDefaultCalendar().getEvents(from, to).map((e) => {
    let link = '';
    try { link = (e.getHtmlLink && e.getHtmlLink()) || ''; } catch (err) { link = ''; }
    return { title: String(e.getTitle() || ''), start: iso(e.getStartTime()), end: iso(e.getEndTime()), location: String(e.getLocation() || ''),
      description: noPhone(e.getDescription()).slice(0, 300), link: link };
  });
  return { ok: true, events: events };
}
function usage_() {
  const day = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd');
  return { ok: true, gemini_today: Number(PropertiesService.getScriptProperties().getProperty('ai_used_' + day) || 0), gemini_cap: AI_DAILY_MAX };
}

// ---------- POST: changes the user approved on the site ----------
const API_MAX_BODY = 500000;   // the largest call is save_cv (a Word file of up to 300 KB as base64)
function doPost(e) {
  const raw = (e && e.postData && e.postData.contents) || '';
  if (raw.length > API_MAX_BODY) return json_({ ok: false, error: 'too large' });   // checked before it is parsed
  let body;
  try { body = JSON.parse(raw || '{}'); } catch (err) { return json_({ ok: false, error: 'bad json' }); }
  if (!authed_(body.token)) return json_({ ok: false, error: 'unauthorized' });
  if (body.action === 'data') return data_();   // a read: no lock needed
  if (body.action === 'task_state') return json_(nikaTaskState_(body));   // Push.gs: a read of Google Tasks, no lock
  if (body.action === 'calendar_events') { try { return json_(calendarEvents_(body)); } catch (err) { return json_({ ok: false, error: 'calendar error' }); } }   // a read of the default calendar, no lock
  if (body.action === 'usage') return json_(usage_());   // today's Gemini count of this script, no lock
  if (body.action === 'search_mail' || body.action === 'read_thread') {   // Nika's read-only look into Gmail: nothing is changed, no lock
    try { return json_(body.action === 'search_mail' ? searchMail_(body) : readThread_(body)); } catch (err) { return json_({ ok: false, error: 'mail error' }); }   // never the mail text in an error
  }
  const lock = LockService.getScriptLock();
  if (body.action === 'run_feed') {   // runs the hourly feed now; it takes its own locks, so it must not hold this one
    try { return json_(act_(body)); } catch (err) { return json_({ ok: false, error: String(err && err.message || err) }); }
  }
  try { lock.waitLock(20000); } catch (err) { return json_({ ok: false, error: 'busy' }); }
  try {
    const r = act_(body);
    return json_(r);
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

const RUN_FEED_GAP_MS = 2 * 60 * 1000;
function runFeedNow_() {
  const props = PropertiesService.getScriptProperties();
  // the gap check and the timestamp are one step under the lock, so two quick calls cannot both pass
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { ok: false, error: 'busy' };   // the hourly run (or another action) is in progress
  try {
    const lastRun = Number(props.getProperty('run_feed_at') || 0);
    if (lastRun && Date.now() - lastRun < RUN_FEED_GAP_MS) return { ok: false, error: 'too_soon' };
    props.setProperty('run_feed_at', String(Date.now()));
  } finally {
    lock.releaseLock();   // runFeed takes its own locks
  }
  runFeed();
  const st = readTab_('סטטוס')[0] || {};
  return { ok: true, new_mails: Number(st.new_mails) || 0, new_jobs: Number(st.new_jobs) || 0 };
}

function act_(b) {
  const A = API_TABS.applications.name, E = API_TABS.events.name, L = API_TABS.job_leads.name;
  const t = today_();
  switch (b.action) {
    case 'update_application': {
      if (!b.id) return { ok: false, error: 'missing id' };
      const sh = sheetOf_(A); const row = findRow_(sh, b.id);
      if (row < 0) return { ok: false, error: 'not found' };
      const head = header_(sh); const cur = sh.getRange(row, 1, 1, head.length).getValues()[0];
      const get = (k) => cur[head.indexOf(k)];
      const patch = { last_update: t };
      if (b.status != null) { if (API_STATUSES.indexOf(b.status) < 0) return { ok: false, error: 'bad status' }; patch.status = b.status; }
      if (b.next_step != null) patch.next_step = clean_(b.next_step);
      if (b.note) patch.note = [String(get('note') || ''), clean_(b.note)].filter(Boolean).join(' · ');
      ['followup_after', 'followup_draft', 'followup_sent'].forEach((k) => { if (b[k] != null) patch[k] = clean_(b[k]); });
      if (patch.status === 'נדחה') { patch.next_step = patch.next_step || ''; patch.followup_after = ''; }
      if ((patch.status === 'הוגש' || patch.status === 'בתהליך') && b.followup_after == null) patch.followup_after = plusDays_(t, 10);
      updateRow_(A, b.id, patch);
      if (b.status && b.status !== get('status')) {
        const kind = b.status === 'נדחה' ? 'דחייה' : b.status === 'ראיון' ? 'ראיון' : b.status === 'הצעה' ? 'הצעה' : 'התקדמות';
        appendRow_(E, { id: 'site-' + Date.now().toString(36), date: t, company: get('company'), role: get('role'), kind, text: clean_('עדכון מהאתר: ' + (b.note || b.next_step || b.status)), link: '', action: false, mail_state: 'נקרא', thread_id: '', msg_id: '' });
      }
      return { ok: true, id: b.id };
    }
    case 'add_application': {
      if (!b.company || !b.role) return { ok: false, error: 'missing company/role' };
      const exists = readTab_(A).some((r) => (b.job_id && r.job_id && String(r.job_id) === String(b.job_id)) || (slug_(r.company) === slug_(b.company) && slug_(r.role) === slug_(b.role)));
      if (exists) return { ok: false, error: 'exists' };
      const applied = /^\d{4}-\d{2}-\d{2}$/.test(b.applied || '') ? b.applied : t;
      const id = slug_(b.company + '-' + b.role) + '-' + Date.now().toString(36).slice(-4);
      appendRow_(A, { id, company: clean_(b.company), role: clean_(b.role), job_id: clean_(b.job_id || ''), channel: clean_(b.channel || ''), applied,
        status: API_STATUSES.indexOf(b.status) >= 0 ? b.status : 'הוגש', last_update: t, next_step: 'ממתין לתגובה', note: clean_(b.note || 'נוסף מהאתר'),
        link: clean_(b.link || ''), followup_after: plusDays_(applied, 10), relevant: '' });
      appendRow_(E, { id: 'site-' + Date.now().toString(36), date: applied, company: clean_(b.company), role: clean_(b.role), kind: 'הגשה', text: 'הגשה (נוספה מהאתר)', link: clean_(b.link || ''), action: false, mail_state: 'נשלח ממך', thread_id: '', msg_id: '' });
      try { markLeadsApplied_(b.company, b.role, b.job_id); } catch (e) { console.warn('lead apply', e); }   // Leads.gs: the lead is 'הוגש', its task ticked
      return { ok: true, id };
    }
    case 'add_event': {
      if (!b.company || !b.text) return { ok: false, error: 'missing company/text' };
      const id = 'site-' + Date.now().toString(36);
      appendRow_(E, { id, date: /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : t, company: clean_(b.company), role: clean_(b.role || ''),
        kind: API_KINDS.indexOf(b.kind) >= 0 ? b.kind : 'התקדמות', text: clean_(b.text), link: clean_(b.link || ''), action: false,
        mail_state: clean_(b.mail_state || 'נקרא'), thread_id: clean_(b.thread_id || ''), msg_id: '' });
      return { ok: true, id };
    }
    case 'set_event_state': {   // { id, state: 'עניתי' | 'לא רלוונטי' } → mail_state 'שלחת תגובה' | 'לא רלוונטי', action off
      if (!b.id) return { ok: false, error: 'missing id' };
      if (b.state !== 'עניתי' && b.state !== 'לא רלוונטי') return { ok: false, error: 'bad state' };
      if (findRow_(sheetOf_(E), b.id) < 0) return { ok: false, error: 'not found' };
      const mail_state = b.state === 'עניתי' ? 'שלחת תגובה' : 'לא רלוונטי';
      updateRow_(E, b.id, { mail_state, action: false });
      return { ok: true, id: b.id, mail_state };
    }
    case 'run_feed':   // the dashboard's "update now": one run at most every 2 minutes
      return runFeedNow_();
    case 'remove_lead': {
      if (!b.id) return { ok: false, error: 'missing id' };
      const sh = sheetOf_(L); const row = findRow_(sh, b.id);
      if (row < 0) return { ok: false, error: 'not found' };
      // kept, not deleted: the lead goes to 'לא רלוונטי' with the reason, so the history stays; its Google Task is ticked
      const lead = readTab_(L).filter((r) => String(r.id) === String(b.id))[0] || {};
      const d = t.split('-'), reason = clean_(b.reason || 'הוסרה מהרשימה').replace(/\s+/g, ' ').trim().slice(0, 120);
      updateRow_(L, b.id, { status: 'לא רלוונטי', why: reason + ' (' + d[2] + '.' + d[1] + ')' });
      completeLeadTask_(lead.id ? lead : { id: b.id });
      return { ok: true, id: b.id, status: 'לא רלוונטי' };
    }
    case 'delete_draft':   // Gmail drafts of an application's thread(s); only after the owner's approval
      return deleteDraft_(b);
    case 'create_draft': {
      const to = String(b.to || '').trim();
      if (to && (/[,;<>"\s]/.test(to) || !/^[^@]+@[^@]+\.[^@]+$/.test(to))) return { ok: false, error: 'bad address' };
      if (!b.subject && !b.body) return { ok: false, error: 'empty draft' };
      const subj = String(b.subject || '').slice(0, 300), text = String(b.body || '').slice(0, 10000);
      // optional thread_id: a reply inside that thread, only when `to` is the sender of one of its messages
      if (b.thread_id && to) {
        let msg = null;
        try {
          const th = GmailApp.getThreadById(String(b.thread_id));
          const msgs = th ? th.getMessages() : [];
          for (let i = msgs.length - 1; i >= 0 && !msg; i--) {
            const m = /<([^>]+)>/.exec(String(msgs[i].getFrom())); const from = (m ? m[1] : String(msgs[i].getFrom())).trim().toLowerCase();
            if (from === to.toLowerCase()) msg = msgs[i];
          }
          if (msg) {
            const rd = subj ? msg.createDraftReply(text, { subject: subj }) : msg.createDraftReply(text);
            return { ok: true, draft_id: rd.getId(), draft_link: 'https://mail.google.com/mail/#drafts', url: 'https://mail.google.com/mail/#drafts', in_thread: true };
          }
        } catch (e) { /* unknown thread or reply failed: fall back to a standalone draft */ }
      }
      const d = GmailApp.createDraft(to, subj, text);
      return { ok: true, draft_id: d.getId(), draft_link: 'https://mail.google.com/mail/#drafts', url: 'https://mail.google.com/mail/#drafts', in_thread: false };
    }
    case 'save_cv':   // the tailored CV file from the dashboard → Drive, linked to the application
      return saveCv_(b);
    case 'add_task':   // Nika's reminder → a task in the job-search list (Push.gs)
      return nikaTaskAdd_(b);
    default:
      return { ok: false, error: 'unknown action' };
  }
}

// ---------- search_mail / read_thread: Nika reads the owner's Gmail, read-only ----------
const MAIL_DAYS = 60, MAIL_TEXT = 1200;
/**
 * A safe Gmail search from free text. Allowed: words, "quoted phrases", from:x, subject:x (or subject:"…"),
 * newer_than:Nd (N ≤ 60). Everything else (other operators, label:, in:, OR, braces, -) is dropped. Always limited
 * to the last 60 days, without spam and trash. Returns '' when nothing usable is left.
 */
function mailQuery_(query) {
  const src = String(query == null ? '' : query).slice(0, 300);
  const WORD = '[\\p{L}\\p{N}._@\'-]{1,60}';
  const re = new RegExp('newer_than:(\\d{1,3})d|(?:(from|subject):)?(?:"([^"]{1,80})"|(' + WORD + '))', 'gu');
  const parts = []; let days = MAIL_DAYS, m;
  while ((m = re.exec(src)) && parts.length < 8) {
    if (m[1]) { days = Math.max(1, Math.min(MAIL_DAYS, Number(m[1]))); continue; }
    // a bare word that is a boolean, an exclusion (-x) or an operator name (label:, in:, has:, to:…) is not searched
    if (!m[2] && m[4] && (/^(?:OR|AND|NOT|AROUND)$/.test(m[4]) || /^-/.test(m[4]) || src.charAt(re.lastIndex) === ':')) continue;
    const body = (m[3] != null ? m[3] : m[4]).replace(/["\\]/g, '').replace(/^-+/, '').trim();
    if (!body) continue;
    const val = m[3] != null || /\s/.test(body) ? '"' + body + '"' : body;
    parts.push(m[2] ? m[2] + ':' + val : val);
  }
  if (!parts.length) return '';
  return parts.join(' ') + ' newer_than:' + days + 'd -in:spam -in:trash';
}
/** The new text of a mail as plain text: quoted lines and the "On … wrote" tail removed, phone numbers stripped, ~1200 characters. */
function mailText_(body) {
  const keep = [];
  for (const l of String(body || '').replace(/\r/g, '').split('\n')) {
    if (/^\s*>/.test(l) || /^\s*On\b.*\bwrote:?\s*$/i.test(l) || /^\s*בתאריך.*כתב/.test(l) || /^\s*-{2,}\s*(?:Original Message|Forwarded)/i.test(l) || /^\s*(?:From|מאת):\s.*@/.test(l)) break;
    keep.push(l);
  }
  return STRIP_PHONES(keep.join('\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()).slice(0, MAIL_TEXT);
}
function mailView_(msg) {
  const from = String(msg.getFrom() || '');
  const name = from.replace(/<[^>]*>/, '').replace(/^["'\s]+|["'\s]+$/g, '').slice(0, 80);
  return { date: Utilities.formatDate(msg.getDate(), API_TZ, 'yyyy-MM-dd HH:mm'), from: senderEmail_(from), from_name: STRIP_PHONES(name), text: mailText_(msg.getPlainBody()) };
}
function isMine_(msg) {
  const me = String(Session.getActiveUser().getEmail() || '').toLowerCase();
  return !!me && senderEmail_(msg.getFrom()) === me;
}
/** b: { query, max }. For each thread (max 5): the last message NOT written by the owner (a thread that is only their own sent mail has no text). */
function searchMail_(b) {
  const q = mailQuery_(b.query);
  if (!q) return { ok: false, error: 'bad query' };
  const max = Math.max(1, Math.min(5, Number(b.max) || 3));
  const out = [];
  GmailApp.search(q, 0, max * 2).forEach((th) => {
    if (out.length >= max) return;
    const msgs = th.getMessages();
    if (!msgs.length) return;
    const last = msgs[msgs.length - 1], theirs = msgs.filter((m) => !isMine_(m)).pop();
    const subject = String(th.getFirstMessageSubject() || '').slice(0, 200);
    const v = theirs ? mailView_(theirs) : { date: Utilities.formatDate(last.getDate(), API_TZ, 'yyyy-MM-dd HH:mm'), from: senderEmail_(last.getFrom()), from_name: '', text: '' };
    if (BLOCKED.test(subject + ' ' + v.from + ' ' + v.from_name + ' ' + v.text)) return;
    out.push({ thread_id: th.getId(), date: v.date, from: v.from, from_name: v.from_name, subject, text: v.text, own_last: !theirs ? true : isMine_(last) });
  });
  return { ok: true, threads: out };
}
/** b: { thread_id }. The last 3 messages, each trimmed the same way (the owner's own ones included: he asked about this thread). */
function readThread_(b) {
  const id = String(b.thread_id || '');
  if (!/^[0-9a-zA-Z]{8,40}$/.test(id)) return { ok: false, error: 'bad thread' };
  const th = GmailApp.getThreadById(id);
  if (!th) return { ok: false, error: 'not found' };
  const subject = String(th.getFirstMessageSubject() || '').slice(0, 200);
  const msgs = th.getMessages().slice(-3).map((m) => ({ ...mailView_(m), mine: isMine_(m) }));
  if (BLOCKED.test(subject + ' ' + msgs.map((m) => m.from + ' ' + m.from_name + ' ' + m.text).join(' '))) return { ok: false, error: 'not found' };
  return { ok: true, thread_id: id, subject, messages: msgs };
}

// ---------- delete_draft: the Gmail drafts that belong to one application ----------
/** b: { id } (or { company, role }). Deletes the drafts in the application's threads (thread_id, followup_thread, the follow-up draft's link). */
function deleteDraft_(b) {
  const A = API_TABS.applications.name, apps = readTab_(A);
  const app = apps.filter((a) => b.id && String(a.id) === String(b.id))[0] ||
    (!b.id && b.company ? apps.filter((a) => slug_(a.company) === slug_(b.company) && (!b.role || slug_(a.role) === slug_(b.role)))[0] : null);
  if (!app) return { ok: false, error: 'not found' };
  const threads = new Set([app.thread_id, app.followup_thread, (String(app.followup_draft || '').match(/#(?:all|drafts|inbox|sent)\/([0-9a-zA-Z]{8,})/) || [])[1]].map((x) => String(x || '')).filter(Boolean));
  let deleted = 0;
  GmailApp.getDrafts().forEach((d) => {
    try {
      const tid = String(d.getMessage().getThread().getId());
      if (threads.has(tid)) { d.deleteDraft(); deleted++; }
    } catch (e) { console.warn('delete_draft', e); }
  });
  const patch = { last_update: today_() };
  if (app.followup_draft) patch.followup_draft = '';
  if (/טיוטת הפולואפ/.test(String(app.next_step || ''))) patch.next_step = '';
  updateRow_(A, app.id, patch);
  completeTask_('fu_' + app.id, 'לשלוח פולואפ – ' + app.company);
  return { ok: true, id: app.id, deleted };
}

// ---------- the CV file sent for a job: a copy in Drive, linked to the application ----------
const CV_FOLDER = 'קורות חיים שנשלחו';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
/** Adds a column at the end of a tab when it is missing (older sheets were made before the column existed). */
function ensureCol_(tab, col) {
  const sh = sheetOf_(tab);
  const head = header_(sh);
  if (head.indexOf(col) < 0) sh.getRange(1, head.length + 1).setValue(col);
}
/** b: { file_name: '...docx', b64, company, role, app_id }. Returns { ok, url, app_id } (app_id empty when no application matched). */
function saveCv_(b) {
  const name = String(b.file_name || '').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 120);
  if (!/\.docx$/i.test(name) || !b.b64) return { ok: false, error: 'bad file' };
  let bytes;
  try { bytes = Utilities.base64Decode(String(b.b64)); } catch (e) { return { ok: false, error: 'bad file' }; }
  if (!bytes.length || bytes.length > 300000) return { ok: false, error: 'bad size' };
  const folder = ownFolder_('cv_folder_id', CV_FOLDER);   // Shared.gs: pinned by id, owned by me (never a look-alike shared folder)
  const url = folder.createFile(Utilities.newBlob(bytes, DOCX_MIME, name)).getUrl();
  const A = API_TABS.applications.name;
  const apps = readTab_(A);
  const hit = apps.filter((r) => b.app_id && String(r.id) === String(b.app_id))[0] ||
    apps.filter((r) => b.company && slug_(r.company) === slug_(b.company) && (!b.role || slug_(r.role) === slug_(b.role)))[0];
  if (!hit) return { ok: true, url: url, app_id: '' };
  ensureCol_(A, 'cv_link');
  updateRow_(A, hit.id, { cv_version: name, cv_link: url });
  return { ok: true, url: url, app_id: hit.id };
}
