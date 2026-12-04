/**
 * Watchdog.gs — makes sure the automation never fails silently, plus a weekly copy of the Sheet.
 * Run setupWatchdog() once: watchdog() then checks the "סטטוס" tab every 3 hours and alerts on the phone (notify_).
 * backupSheet_() is called from runFeed; it copies the Sheet at most once every 7 days and keeps the 8 newest copies.
 */
const WATCHDOG_HOURS = 3;                        // a run older than this = a problem
const BACKUP_FOLDER = 'Job Feed – גיבויים';
const BACKUP_PREFIX = 'Job Feed גיבוי ';
const BACKUP_KEEP = 8, BACKUP_DAYS = 7;

function setupWatchdog() {
  ScriptApp.getProjectTriggers().forEach((t) => { if (t.getHandlerFunction() === 'watchdog') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('watchdog').timeBased().everyHours(WATCHDOG_HOURS).create();
  watchdog();
}

// 'yyyy-MM-dd HH:mm' (Israel time, maybe with " (רץ…)") or a Date the Sheet made of it → Date, or null
function parseRunTime_(v) {
  if (v && typeof v.getTime === 'function') return isNaN(v.getTime()) ? null : new Date(v.getTime());
  const m = String(v || '').match(/(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const back = Utilities.formatDate(new Date(guess), 'Asia/Jerusalem', 'yyyy-MM-dd HH:mm').match(/(\d+)-(\d+)-(\d+) (\d+):(\d+)/);
  const offset = Date.UTC(+back[1], +back[2] - 1, +back[3], +back[4], +back[5]) - guess;   // Israel's offset from UTC at that moment
  return new Date(guess - offset);
}

/** {ok, problems:[{key, title, notes}]} — also used by the digest mail. */
function watchdogStatus_() {
  const problems = [];
  const fix = 'מה לעשות: לפתוח את Apps Script (פרויקט Job Feed) ולהריץ runFeed. אם יש שגיאה — לבדוק ב-Executions מה נכשל.';
  let row = [];
  try {
    const st = SpreadsheetApp.openById(SHEET_ID).getSheetByName('סטטוס');
    if (st && st.getLastRow() >= 2) row = st.getRange(2, 1, 1, 5).getValues()[0];
  } catch (e) { problems.push({ key: 'sheet', title: '⚠️ Job Feed: אין גישה לגיליון', notes: String(e && e.message || e) + '\n\n' + fix }); }
  const last = parseRunTime_(row[0]);
  const hours = last ? Math.floor((Date.now() - last.getTime()) / 36e5) : null;
  if (!last) problems.push({ key: 'stale', title: '⚠️ Job Feed: אין ריצה מתועדת', notes: 'בלשונית סטטוס אין זמן ריצה אחרונה.\n\n' + fix });
  else if (hours >= WATCHDOG_HOURS) problems.push({ key: 'stale', title: '⚠️ Job Feed לא רץ ' + hours + ' שעות', notes: 'ריצה אחרונה: ' + row[0] + '\n\n' + fix });
  const err = String(row[4] == null ? '' : row[4]).trim();
  if (err) problems.push({ key: 'error', title: '⚠️ Job Feed: שגיאה', notes: 'השגיאה: ' + err.slice(0, 500) + '\n\n' + fix });
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'runFeed'))
    problems.push({ key: 'trigger', title: '⚠️ Job Feed: אין טריגר שעתי', notes: 'הריצה האוטומטית של runFeed לא מוגדרת.\n\nמה לעשות: לפתוח את Apps Script ולהריץ setup (יוצר מחדש את הטריגר ומריץ את runFeed).' });
  return { ok: !problems.length, problems };
}

/** Every 3 hours: one phone alert per problem per day at most. */
function watchdog() {
  const s = watchdogStatus_();
  const day = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd');
  s.problems.forEach((p) => { try { notify_(p.title, p.notes, 'watchdog_' + p.key + '_' + day); } catch (e) { console.warn('watchdog alert failed', e); } });
  return s;
}

/** A copy of the Sheet into Drive at most once every 7 days; keeps the 8 newest. Never throws. */
function backupSheet_() {
  try {
    const props = PropertiesService.getScriptProperties();
    const lastAt = Number(props.getProperty('backup_last') || 0);
    if (Date.now() - lastAt < BACKUP_DAYS * 864e5) return false;
    const folder = ownFolder_('backup_folder_id', BACKUP_FOLDER);   // Shared.gs: pinned by id, owned by me
    DriveApp.getFileById(SHEET_ID).makeCopy(BACKUP_PREFIX + Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd'), folder);
    props.setProperty('backup_last', String(Date.now()));
    const files = [];
    const fi = folder.getFiles();
    while (fi.hasNext()) { const f = fi.next(); if (f.getName().indexOf(BACKUP_PREFIX) === 0) files.push(f); }
    files.sort((a, b) => b.getDateCreated() - a.getDateCreated());
    files.slice(BACKUP_KEEP).forEach((f) => f.setTrashed(true));   // only old backups, only in this folder
    return true;
  } catch (e) { console.warn('backup failed', e); return false; }
}

/* ===== weekly data-quality check (Sunday 09:00): reports only, changes nothing ===== */
const QUALITY_TOP = 5;
const QUALITY_FN = 'weeklyDataQuality';
const noRole_ = (r) => !String(r || '').trim() || /^לא צוין/.test(String(r).trim());

/** { dups, roles, orphans, leads }: each a list of short Hebrew lines. */
function dataQuality_() {
  const A = API_TABS.applications.name;
  const apps = readTab_(A).filter((a) => a.id && !BLOCKED.test(a.company + ' ' + a.role));
  const out = { dups: [], roles: [], orphans: [], leads: [] };
  // 1) the same company + role, or the same thread, twice
  const groups = {};
  apps.forEach((a) => {
    if (!noRole_(a.role)) (groups['r|' + slug_(a.company) + '|' + slug_(a.role)] = groups['r|' + slug_(a.company) + '|' + slug_(a.role)] || []).push(a);
    if (a.thread_id) (groups['t|' + a.thread_id] = groups['t|' + a.thread_id] || []).push(a);
  });
  const seen = new Set();
  Object.keys(groups).filter((k) => groups[k].length > 1).forEach((k) => {
    const sig = groups[k].map((a) => a.id).sort().join(',');
    if (seen.has(sig)) return;
    seen.add(sig);
    out.dups.push('כפילות: ' + groups[k][0].company + (noRole_(groups[k][0].role) ? '' : ' – ' + groups[k][0].role) + ' (' + groups[k].length + ' שורות' + (k[0] === 't' ? ', אותו שרשור' : '') + ')');
  });
  // 2) a missing role that a mail subject of the application's thread names (reported, never filled)
  const bySubject = {};
  readTab_('מיילים').forEach((m) => { if (m.thread_id && m.subject) (bySubject[String(m.thread_id)] = bySubject[String(m.thread_id)] || []).push(String(m.subject)); });
  apps.filter((a) => noRole_(a.role)).forEach((a) => {
    const subs = [a.thread_id, a.followup_thread].filter(Boolean).reduce((l, t) => l.concat(bySubject[String(t)] || []), []);
    const cand = subs.map((s) => (typeof roleFromSubject_ === 'function' && roleFromSubject_(s)) || (typeof roleFromOwnSubject_ === 'function' && roleFromOwnSubject_(s)) || '').find(Boolean);
    if (cand) out.roles.push('תפקיד חסר: ' + a.company + ' ← "' + cand + '" (מהנושא)');
  });
  // 3) an event whose application is not in the list
  const threads = new Set(), companies = new Set();
  apps.forEach((a) => { [a.thread_id, a.followup_thread].filter(Boolean).forEach((t) => threads.add(String(t))); companies.add(slug_(a.company)); });
  readTab_(API_TABS.events.name).filter((e) => e.id && e.company && !BLOCKED.test(e.company + ' ' + e.role)).forEach((e) => {
    if ((e.thread_id && threads.has(String(e.thread_id))) || companies.has(slug_(e.company))) return;
    out.orphans.push('אירוע בלי הגשה: ' + e.company + (e.kind ? ' (' + e.kind + ')' : ''));
  });
  // 4) a lead that is still open but has no usable link
  readTab_(API_TABS.job_leads.name).filter((r) => r.id && !/הוגש|לא רלוונטי/.test(String(r.status || '')) && !BLOCKED.test(r.company + ' ' + r.role)).forEach((r) => {
    if (!/^https?:\/\/[^\s/]+\.[^\s/]+/.test(String(r.link || '').trim())) out.leads.push('משרה בלי קישור תקין: ' + r.company + ' – ' + r.role);
  });
  return out;
}

/** Weekly: ONE short Telegram message with the counts, the top 5 items and the dashboard link. Nothing found = nothing sent. */
function weeklyDataQuality() {
  const q = dataQuality_();
  const total = q.dups.length + q.roles.length + q.orphans.length + q.leads.length;
  if (!total) { console.log('data quality: clean'); return { total: 0, sent: false }; }
  const top = [].concat(q.dups, q.roles, q.orphans, q.leads).slice(0, QUALITY_TOP).map((l) => '• ' + String(l).replace(/\*/g, ''));
  const text = ['*בדיקת נתונים שבועית*',
    'כפילויות: ' + q.dups.length + ' · תפקיד חסר: ' + q.roles.length + ' · אירועים בלי הגשה: ' + q.orphans.length + ' · משרות בלי קישור: ' + q.leads.length,
    ...top, total > top.length ? '…ועוד ' + (total - top.length) : '', 'לא שיניתי כלום. לבדיקה: ' + DASHBOARD].filter(Boolean).join('\n');
  const sent = typeof tgSend_ === 'function' ? tgSend_(text) : false;
  return { total, sent };
}

/** Sunday 09:00 trigger (replaces an old one). */
function setupDataQuality() {
  ScriptApp.getProjectTriggers().forEach((t) => { if (t.getHandlerFunction() === QUALITY_FN) ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger(QUALITY_FN).timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(9).nearMinute(0).inTimezone('Asia/Jerusalem').create();
  PropertiesService.getScriptProperties().setProperty('quality_trigger_v1', '1');
}
/** From runFeed: the weekly trigger is made once by itself if it is missing (guarded by a Script Property, so a deliberate delete stays deleted). */
function ensureQualityTrigger_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('quality_trigger_v1') === '1') return false;
  if (ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === QUALITY_FN)) { props.setProperty('quality_trigger_v1', '1'); return false; }
  setupDataQuality();
  return true;
}
