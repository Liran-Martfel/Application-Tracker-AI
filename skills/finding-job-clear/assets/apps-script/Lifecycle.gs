/**
 * Lifecycle.gs — what happens to an application after it is sent (ninth file in the "Job Feed" project).
 * Runs every hour from runFeed, without Claude:
 *  1) a ✓ on an interview/assignment task in Google Tasks → "היה ראיון, מחכים לעדכון" (or the assignment was handed in)
 *  2) an interview whose date (from the mail) has passed → the same, so nothing waits for a ✓ forever
 *  3) a follow-up you sent in the application's mail thread → recorded on the application ("נשלח פולואפ"), the clock restarts
 *  4) 45 days with no news (no mail from the company, no update, no follow-up of yours) → the application goes to the archive;
 *     a new mail from the company brings it back
 *  5) mails marked "לא נקרא" in the events tab that you have read in Gmail since → "נקרא", so no part shows old mail as new
 * Uses readTab_/updateRow_/appendRow_/slug_/plusDays_/today_ (Api.gs) and taskListId_/BLOCKED/TASK_LIST (Code.gs).
 */
const ARCHIVE_DAYS = 45;          // a month and a half
const AFTER_INTERVIEW_FU = 7;     // a follow-up is worth it a week after an interview with no news

const lcDay_ = (d) => Utilities.formatDate(d instanceof Date ? d : new Date(d), 'Asia/Jerusalem', 'yyyy-MM-dd');
const lcShort_ = (s) => String(s).slice(8, 10) + '.' + String(s).slice(5, 7);
const lcDate_ = (v) => (v instanceof Date ? lcDay_(v) : String(v || '').slice(0, 10));

function lifecycle_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { console.warn('lifecycle: busy, skipped'); return { skipped: true }; }
  try {
    const A = API_TABS.applications.name, E = API_TABS.events.name;
    const apps = readTab_(A), events = readTab_(E), mails = readTab_('מיילים');
    const out = { done: 0, afterInterview: 0, followups: 0, archived: 0, back: 0, read: 0 };
    const today = today_();
    const findApp = (company, role) => {
      const same = apps.filter((a) => slug_(a.company) === slug_(company) && a.status !== 'נדחה');
      if (role) { const r = same.filter((a) => slug_(a.role) === slug_(role)); if (r.length) return r[r.length - 1]; }
      return same.length === 1 ? same[0] : null;
    };
    const waitingEvents = (app, kinds) => events.filter((e) => /^true$/i.test(String(e.action)) && kinds.indexOf(e.kind) >= 0 &&
      ((app.thread_id && String(e.thread_id) === String(app.thread_id)) || slug_(e.company) === slug_(app.company)));
    const closeWaiting = (app, kinds, state) => waitingEvents(app, kinds).forEach((e) => { updateRow_(E, e.id, { action: false, mail_state: state }); e.action = false; e.mail_state = state; });
    const note = (app, kind, text, state) => appendRow_(E, { id: 'life-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4), date: today, company: app.company, role: app.role, kind, text, link: app.link || '', action: false, mail_state: state || 'נקרא', thread_id: app.thread_id || '', msg_id: '' });
    const patch = (app, p) => { p.last_update = today; updateRow_(A, app.id, p); Object.assign(app, p); };

    // 1) ✓ in Google Tasks on an interview / assignment task this script made ("ראיון – Company (Role)")
    try { out.done = tasksDone_(findApp, (app, kind, when) => {
      if (kind === 'ראיון') { patch(app, { status: app.status === 'הצעה' ? 'הצעה' : 'ראיון', next_step: 'היה ראיון, מחכים לעדכון', followup_after: plusDays_(when, AFTER_INTERVIEW_FU) }); closeWaiting(app, ['ראיון'], 'נקרא'); note(app, 'ראיון', 'סימנת ✓ שהראיון התקיים. מחכים לעדכון מהחברה'); }
      else if (kind === 'מטלה') { patch(app, { next_step: 'המטלה הוגשה, מחכים לעדכון', followup_after: plusDays_(when, AFTER_INTERVIEW_FU) }); closeWaiting(app, ['התקדמות'], 'המטלה בוצעה'); note(app, 'התקדמות', 'סימנת ✓ שהמטלה הוגשה. מחכים לעדכון מהחברה', 'המטלה בוצעה'); }
    }); } catch (e) { console.warn('lifecycle: tasks', e); }

    // 2) an interview whose real date (it was in the mail, not an estimate) passed yesterday or before
    const props = PropertiesService.getScriptProperties(), all = props.getProperties();
    Object.keys(all).filter((k) => /^alert_/.test(k) && /\|ראיון\|/.test(k)).forEach((k) => {
      let o = null; try { o = JSON.parse(all[k]); } catch (e) { return; }
      if (!o || !o.at || /יעד משוער/.test(o.notes || '') || props.getProperty('passed_' + k)) return;
      if (o.at > Date.now() - 864e5) return;
      const m = String(o.what || '').match(/^ראיון – (.+?)(?: \((.+)\))?$/); if (!m) return;
      const app = findApp(m[1], m[2]);
      props.setProperty('passed_' + k, '1');
      if (!app || BLOCKED.test(app.company) || /היה ראיון/.test(app.next_step || '')) return;
      patch(app, { next_step: 'היה ראיון, מחכים לעדכון', followup_after: plusDays_(lcDay_(new Date(o.at)), AFTER_INTERVIEW_FU) });
      closeWaiting(app, ['ראיון'], 'נקרא'); note(app, 'ראיון', 'מועד הראיון עבר. מחכים לעדכון מהחברה'); out.afterInterview++;
    });

    // 3) follow-ups: a mail you sent in the application's thread, after the application day
    const byThread = {};
    mails.forEach((m) => { const t = String(m.thread_id || ''); if (t) (byThread[t] = byThread[t] || []).push(m); });
    apps.forEach((app) => {
      if ((!app.thread_id && !app.followup_thread) || app.status === 'נדחה' || BLOCKED.test(app.company)) return;
      // the application's own thread, and the thread of a follow-up written as a new mail (followup_thread, set in Code.gs)
      const sent = [app.thread_id, app.followup_thread].filter(Boolean).reduce((all, t) => all.concat(byThread[String(t)] || []), []).filter((m) => m.direction === 'יוצא' && lcDate_(m.date) > lcDate_(app.applied)).map((m) => lcDate_(m.date)).sort();
      const last = sent[sent.length - 1];
      if (!last || last <= lcDate_(app.followup_sent)) return;
      patch(app, { followup_sent: last, followup_after: '', next_step: 'נשלח פולואפ ב-' + lcShort_(last) + ', מחכים לתשובה' });
      note(app, 'פנייה', 'שלחת פולואפ ב-' + lcShort_(last), 'נשלח ממך'); out.followups++;
    });

    // 4) the archive: 45 days since the last sign of life (applied, an update, your follow-up, any mail in the thread)
    const lastLife = (app) => {
      const dates = [lcDate_(app.applied), lcDate_(app.followup_sent)];
      [app.thread_id, app.followup_thread].forEach((t) => (byThread[String(t || '')] || []).forEach((m) => dates.push(lcDate_(m.date))));
      events.forEach((e) => { if (!/^life-/.test(String(e.id)) && ((app.thread_id && String(e.thread_id) === String(app.thread_id)) || (slug_(e.company) === slug_(app.company) && slug_(e.role) === slug_(app.role)))) dates.push(lcDate_(e.date)); });
      return dates.filter(Boolean).sort().pop() || '';
    };
    const limit = lcDay_(new Date(Date.now() - ARCHIVE_DAYS * 864e5));
    apps.forEach((app) => {
      if (BLOCKED.test(app.company)) return;
      const archived = app.relevant === false || String(app.relevant).toLowerCase() === 'false';
      const life = lastLife(app), since = props.getProperty('archived_' + app.id);
      if (archived && since && life > since) {   // the company wrote again: back from the archive
        patch(app, { relevant: '', next_step: 'חזר מהארכיון: יש עדכון חדש' }); props.deleteProperty('archived_' + app.id);
        note(app, 'ארכיון', 'חזר מהארכיון: הגיע עדכון חדש'); out.back++; return;
      }
      if (archived || ['הוגש', 'בתהליך', 'ראיון'].indexOf(app.status) < 0 || !life || life >= limit) return;
      patch(app, { relevant: false, followup_after: '', next_step: 'בארכיון: חודש וחצי בלי תשובה (מאז ' + lcShort_(life) + ')' });
      props.setProperty('archived_' + app.id, today);
      note(app, 'ארכיון', 'הועבר לארכיון: חודש וחצי בלי תשובה מאז ' + lcShort_(life)); out.archived++;
    });
    // 5) the mail state in the events tab follows Gmail (a few threads per run, the newest first)
    try { out.read = refreshMailState_(events, E); } catch (e) { console.warn('lifecycle: mail state', e); }
    console.log('lifecycle', JSON.stringify(out));
    return out;
  } finally { lock.releaseLock(); }
}

const UNREAD_STATE = 'לא נקרא — כדאי להיכנס', MAX_THREADS_PER_RUN = 40;
function refreshMailState_(events, E) {
  const todo = events.filter((e) => e.mail_state === UNREAD_STATE && e.thread_id).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const unread = {}; let n = 0;
  todo.forEach((e) => {
    const t = String(e.thread_id);
    if (!(t in unread)) {
      if (Object.keys(unread).length >= MAX_THREADS_PER_RUN) return;
      let th; try { th = GmailApp.getThreadById(t); } catch (x) { unread[t] = true; return; }   // Gmail failed: leave it as it is
      unread[t] = th ? th.isUnread() : false;   // a thread that is gone counts as read
    }
    if (unread[t]) return;
    const state = /^true$/i.test(String(e.action)) ? 'נקרא — מחכה לתגובה שלך' : 'נקרא';
    updateRow_(E, e.id, { mail_state: state }); e.mail_state = state; n++;
  });
  return n;
}

// completed tasks in the job-search list that this script made, each handled once
function tasksDone_(findApp, onDone) {
  if (typeof Tasks === 'undefined') return 0;
  const list = taskListId_(); if (!list) return 0;
  const props = PropertiesService.getScriptProperties();
  const items = (Tasks.Tasks.list(list, { showCompleted: true, showHidden: true, maxResults: 100, completedMin: new Date(Date.now() - 30 * 864e5).toISOString() }) || {}).items || [];
  let n = 0;
  items.forEach((t) => {
    if (t.status !== 'completed' || props.getProperty('done_' + t.id)) return;
    const m = String(t.title || '').match(/^(ראיון|מטלה) – (.+?)(?: \((.+)\))?$/);
    props.setProperty('done_' + t.id, '1');
    if (!m || BLOCKED.test(t.title)) return;
    const app = findApp(m[2], m[3]); if (!app) return;
    onDone(app, m[1], lcDay_(t.completed ? new Date(t.completed) : new Date())); n++;
  });
  return n;
}

/* ===== Gmail labels by status: exactly one of חיפוש עבודה/<status> on every application thread ===== */
const STATUS_LABELS = ['הוגש', 'בתהליך', 'ראיון', 'הצעה', 'נדחה', 'ארכיון'];
const LABEL_MAX = 50;   // threads looked at per run; a cursor moves on, so every thread gets its turn
const isArchived_ = (a) => a.relevant === false || String(a.relevant).toLowerCase() === 'false';
/** The status label an application deserves: the archive first, then its status; '' = none. */
const appLabel_ = (a) => (isArchived_(a) ? 'ארכיון' : STATUS_LABELS.slice(0, 5).indexOf(a.status) >= 0 ? a.status : '');

function labelByStatus_(max) {
  max = Math.min(Number(max) || LABEL_MAX, LABEL_MAX);
  const props = PropertiesService.getScriptProperties();
  const want = {};
  readTab_(API_TABS.applications.name).forEach((a) => {
    const lab = appLabel_(a);
    if (!lab || BLOCKED.test(a.company + ' ' + a.role)) return;
    [a.thread_id, a.followup_thread].filter(Boolean).forEach((t) => { want[String(t)] = lab; });
  });
  const ids = Object.keys(want).sort();
  if (!ids.length) return { checked: 0, changed: 0 };
  const start = (Number(props.getProperty('label_cursor')) || 0) % ids.length;
  const batch = ids.slice(start, start + max);
  if (batch.length < max) batch.push(...ids.slice(0, Math.min(max - batch.length, start)));
  props.setProperty('label_cursor', String((start + batch.length) % ids.length));
  const full = (n) => LABEL + '/' + n;
  const objs = {};
  const label = (n) => objs[n] || (objs[n] = GmailApp.getUserLabelByName(full(n)) || GmailApp.createLabel(full(n)));
  let changed = 0;
  batch.forEach((id) => {
    try {
      const th = GmailApp.getThreadById(id);
      if (!th) return;
      const have = th.getLabels().map((l) => l.getName());
      let touched = false;
      STATUS_LABELS.filter((n) => n !== want[id] && have.indexOf(full(n)) >= 0).forEach((n) => { th.removeLabel(label(n)); touched = true; });
      if (have.indexOf(full(want[id])) < 0) { th.addLabel(label(want[id])); touched = true; }
      if (touched) changed++;
    } catch (e) { console.warn('label skipped', id, e); }
  });
  console.log('status labels', JSON.stringify({ checked: batch.length, changed }));
  return { checked: batch.length, changed };
}

/* ===== follow-ups in Calendar: one all-day event "פולואפ – Company (Role)" on the follow-up day ===== */
const FU_CAL_MAX = 25;   // calendar calls per run
/** The same eligibility as followupDrafts_ (Prep.gs) except the date: still waiting, a real direct address, 10+ days after applying. Returns the event day, or ''. */
function followupCalDay_(a) {
  if (['הוגש', 'בתהליך'].indexOf(a.status) < 0 || isArchived_(a) || a.followup_sent || !a.followup_after || !a.thread_id) return '';
  if (!JS_EMAIL.test(String(a.direct_contact || '').trim()) || BLOCKED.test(a.company + ' ' + a.role)) return '';
  const after = lcDate_(a.followup_after), applied = lcDate_(a.applied);
  const min = applied ? plusDays_(applied, 10) : '';
  return min && min > after ? min : after;
}
function calendarFollowups_(max) {
  max = max || FU_CAL_MAX;
  const props = PropertiesService.getScriptProperties(), cal = CalendarApp.getDefaultCalendar(), today = today_();
  const apps = readTab_(API_TABS.applications.name), ids = new Set(apps.map((a) => String(a.id)));
  const out = { created: 0, removed: 0 };
  const saved = (k) => { try { return JSON.parse(props.getProperty(k) || 'null'); } catch (e) { return null; } };
  const drop = (k, s) => { try { const ev = cal.getEventById(s.ev); if (ev) ev.deleteEvent(); } catch (e) { console.warn('follow-up event delete failed', e); } props.deleteProperty(k); out.removed++; };
  let calls = 0;
  apps.forEach((a) => {
    if (!a.id || calls >= max) return;
    const key = 'fu_cal_' + a.id, s = saved(key), day = followupCalDay_(a);
    if (s && s.date === day) return;   // already there
    if (s) { if (s.date < today) props.deleteProperty(key); else { drop(key, s); calls++; } }   // sent / rejected / archived / date moved: the old event goes (a past one stays as history)
    if (!day || day < today || calls >= max) return;
    const [y, m, d] = day.split('-').map(Number);
    const title = 'פולואפ – ' + a.company + (a.role && !/^לא צוין/.test(a.role) ? ' (' + a.role + ')' : '');
    const ev = cal.createAllDayEvent(title, new Date(y, m - 1, d), { description: 'לשלוח פולואפ.\nהשרשור: ' + threadLink_(a.thread_id) + '\nהדשבורד: ' + DASHBOARD });
    props.setProperty(key, JSON.stringify({ ev: ev.getId(), date: day }));
    out.created++; calls++;
  });
  // an application that was deleted: its event goes too
  const all = props.getProperties();
  Object.keys(all).filter((k) => /^fu_cal_/.test(k) && !ids.has(k.slice(7)) && calls < max).forEach((k) => { const s = saved(k); if (s) drop(k, s); calls++; });
  console.log('follow-up calendar', JSON.stringify(out));
  return out;
}
