/**
 * Leads.gs — scores new LinkedIn jobs with Gemini, without Claude (fourth file in the "Job Feed" project).
 * 'משרות' → one Gemini call per run (up to 8 jobs) → good fits go to 'משרות מומלצות'; strong fits get a Google Task.
 * Uses readTab_/appendRow_/today_ (Api.gs), askGemini_/ownerProfile_ (Shared.gs), BLOCKED/ensureTask_/DASHBOARD (Code.gs).
 * The score is kept at the start of `why` ("85 · …"), so the tab keeps its columns.
 * Every job_id it looked at (fits and rejects) is remembered in the 'leads_scored' property, so nothing is scored twice.
 */
const LEADS_MAX = 8;
const LEADS_DAYS = 14;                 // only jobs seen in the last two weeks
const LEADS_KEEP = 400;                // how many scored job_ids the property remembers
const LEADS_STRONG = 75;               // 'מתאים מאוד' with this score or more → a Google Task
const LEADS_SENIOR = /senior|staff|principal|\blead\b|director|head of|\bvp\b|\bsr\b|phd|expert|מנוסה|בכיר/i;
// a junior / entry-level title ranks first (same words as the dashboard sort in app-4.js)
const LEADS_JUNIOR = /\bjunior\b|\bjr\b\.?|entry[\s-]?level|\bgraduates?\b|new[\s-]?grad|ג['׳]?ו?ניור|כניסה|מתחיל|בוגר|\b0\s*[-–]\s*2\b/i;
const LEADS_JUNIOR_BOOST = 10;
const LEADS_FITS = ['מתאים מאוד', 'מתאים', 'לא מתאים'];
const LEADS_RESCORE_MAX = 15;          // leads re-checked per run by the one-time rescore
// Tech the title asks for that {{FIRST_NAME_EN}} does not have (same idea as the title filter in Code.gs for the 'משרות' tab)
const LEADS_TECH = /linux|unix|kernel|devops|\bsre\b|sysadmin|system administrator|network engineer|c\+\+|embedded|firmware|fpga|verilog|vhdl|asic|kubernetes|\bk8s\b|hardware|pcb|avionics|חומרה|משובץ/gi;

/**
 * Code-side guard (the prompt rule alone is not reliable): true when the title (or role_desc) asks for a tech from LEADS_TECH
 * that does NOT appear in the CV text. A tech that is in the CV is not punished. No CV text = nothing to compare to = every such tech counts as missing.
 */
function leadTechMisfit_(title, roleDesc) {
  const text = String(title || '') + ' ' + String(roleDesc || '');
  const hits = text.match(LEADS_TECH);
  if (!hits) return false;
  const cv = cvText_().toLowerCase();
  const words = new Set(cv.match(/[a-z0-9+#]+/g) || []);
  return hits.some((h) => { const t = h.toLowerCase(); return !(words.has(t) || (/[\s]/.test(t) && cv.indexOf(t) >= 0)); });
}

/** A junior / entry-level title (and no "2+ years" demand): +10 score, capped at 100. Anything else (or a senior / 2+ years title) keeps its score. */
function leadBoost_(score, title, roleDesc) {
  const text = String(title || '') + ' ' + String(roleDesc || '');
  const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  if (!LEADS_JUNIOR.test(text) || TOO_EXPERIENCED.test(text) || LEADS_SENIOR.test(text)) return s;
  return Math.min(100, s + LEADS_JUNIOR_BOOST);
}

function leadsScored_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('leads_scored') || '[]'); } catch (e) { return []; }
}
function saveLeadsScored_(ids) {
  PropertiesService.getScriptProperties().setProperty('leads_scored', JSON.stringify(ids.slice(-LEADS_KEEP)));
}

function scoreNewLeads_(max) {
  max = Math.min(Number(max) || LEADS_MAX, LEADS_MAX);
  const L = API_TABS.job_leads.name;
  if (!sheetOf_(L)) ensureTabs_();
  const done = new Set(leadsScored_().map(String));
  readTab_(L).forEach((r) => { if (r.id) done.add(String(r.id).replace(/^li-/, '')); });   // 'li-123' = LinkedIn job 123; 'aj-…' / 'dr-…' / 'jm-…' / 'x-…' keep their own prefix
  readTab_(API_TABS.applications.name).forEach((a) => { if (a.job_id) done.add(String(a.job_id)); });   // applied already
  const cutoff = Utilities.formatDate(new Date(Date.now() - LEADS_DAYS * 864e5), API_TZ, 'yyyy-MM-dd');
  const todo = readTab_('משרות')
    .filter((j) => j.job_id && !done.has(String(j.job_id)) && String(j.seen).slice(0, 10) >= cutoff)
    .filter((j) => !BLOCKED.test(j.company + ' ' + j.title) && !LEADS_SENIOR.test(j.title))
    .sort((a, b) => String(b.seen).localeCompare(String(a.seen)))
    .slice(0, max);
  if (!todo.length) return { scored: 0 };

  const list = todo.map((j) => ({ job_id: String(j.job_id), title: j.title, company: j.company, location: j.location }));
  const res = askGemini_(leadsPrompt_(list), { json: true, maxTokens: 2400 });
  if (!res) return { scored: 0, skipped: 'no_ai' };
  return saveLeadScores_(todo, Array.isArray(res) ? res : (res.jobs || res.results || []));
}

// the rules every job is scored by: {{FIRST_NAME_EN}}'s full CV, their target roles, and what they do NOT know
function leadsPrompt_(list) {
  const cv = cvText_();
  return [
    'You screen LinkedIn jobs for this candidate. Be honest and strict; do not invent facts about companies or roles.',
    'CANDIDATE PROFILE:', ownerProfile_(),
    cv ? 'CANDIDATE CV (the only source for their skills):\n' + cv : '',
    'RULES:',
    '- You only know each job\'s title, company and location. Judge ONLY what is written there, against the CV. Never guess requirements that are not written (do not say "companies like this usually require years of experience"); the type of company (consulting, startup, staffing agency, big corporation) is never a reason to reject.',
    '- If the title names a technology, platform or field that is NOT in the CV (for example Linux, Java, C++, C#, .NET, Go, PHP, React, Node.js, iOS, Android, Kubernetes, DevOps, SRE, networking, embedded, hardware, SAP, Salesforce), the fit is "לא מתאים", even if the role type is right.',
    '- A plain "AI Engineer", "AI Software Engineer", "Applied AI Engineer", "AI Developer" or "Python Developer" title with no seniority word is a fit for them ("מתאים מאוד" for AI roles).',
    // the location, roles and experience rules come from the "פרופיל" tab (profile_ in Shared.gs)
    '- Location: ' + profileGet_('כלל מיקום'),
    '- fit "מתאים מאוד" only for the target roles (' + profileGet_('תפקידי יעד') + ') at a level they can get (junior / entry / no long experience demanded).',
    profileGet_('גם פתוח ל') ? '- ' + profileGet_('גם פתוח ל') + ' are "מתאים": they are open to them too, though the target roles come first.' : '',
    profileGet_('לא מתאים') ? '- ' + profileGet_('לא מתאים') + ' are "לא מתאים".' : '',
    '- senior roles, any role that asks for ' + profileYears_() + ' or more years of experience ("' + profileYears_() + '+ years", "' + (profileYears_() + 1) + ' years"' + (profileYears_() === 2 ? ', "שנתיים ומעלה"' : '') + '), and roles in languages they do not know are "לא מתאים". He has ' + profileGet_('ניסיון מעשי') + '.',
    '- PREFER entry-level: a Junior / entry-level / graduate / new grad / "ג׳וניור" / "כניסה" / 0-2 years role in their target areas (target roles or general AI / software / data) is "מתאים מאוד" and scores higher than an equal role without it. A role that demands 2 or more years is still "לא מתאים".',
    '- score 0-100 = how worth it is to apply now. why = 1-2 short Hebrew sentences. about = one short Hebrew line on the company only if you really know it, else "".',
    'Return ONLY a JSON array, one item per job: [{"job_id":"...","score":0,"fit":"מתאים מאוד|מתאים|לא מתאים","why":"...","about":"..."}]',
    'JOBS:', JSON.stringify(list),
  ].filter(Boolean).join('\n');
}

function saveLeadScores_(todo, arr) {
  const t = today_(), at = new Date(); at.setDate(at.getDate() + 2); at.setHours(10, 0, 0, 0);
  const out = { scored: 0, added: 0, tasks: 0 };
  const ids = leadsScored_();
  todo.forEach((j) => {
    const r = arr.find((x) => x && String(x.job_id) === String(j.job_id));
    if (!r || LEADS_FITS.indexOf(r.fit) < 0) return;   // missing or malformed: try again next run
    const score = leadBoost_(r.score, j.title);
    const why = STRIP_PHONES(sanitizeHe_(String(r.why || ''))).replace(/\s+/g, ' ').trim().slice(0, 400);
    ids.push(String(j.job_id)); out.scored++;
    if (r.fit === 'לא מתאים' || leadTechMisfit_(j.title)) return;
    if (j.links) { try { ensureCol_(API_TABS.job_leads.name, 'links'); } catch (e) {} }   // every link of a job seen on several boards
    appendRow_(API_TABS.job_leads.name, { id: leadId_(j.job_id), links: j.links || '', company: j.company, role: j.title, seen: t, fit: r.fit, why: score + ' · ' + why, origin: '',
      location: j.location, status: 'חדש', about: STRIP_PHONES(sanitizeHe_(String(r.about || ''))).slice(0, 300), role_desc: '', link: j.link, mail_link: j.mail_link, source: jobSource_(j.link) + ' + Gemini' });
    out.added++;
    if (r.fit === 'מתאים מאוד' && score >= LEADS_STRONG) {
      try { if (ensureTask_('lead_' + j.job_id, 'להגיש: ' + j.title + ' – ' + j.company, why + '\n' + j.link, at)) out.tasks++; }
      catch (e) { console.warn('lead task failed', e); }
    }
  });
  saveLeadsScored_(ids);
  console.log('leads', JSON.stringify(out));
  return out;
}

/** Strong leads ('מתאים מאוד') seen since `sinceDay` (yyyy-MM-dd), best score first — for the digest mail. */
/**
 * Once per version (v4: after the Linux/tech guard and the AI-Solutions-Engineer-first priority): re-check every recommendation
 * in the tab with the current CV and profile, whatever its status except applied ("הוגש") and already dropped ("לא רלוונטי"),
 * LEADS_RESCORE_MAX per run until done. A job that no longer fits is marked "לא רלוונטי" (kept, not deleted) and leaves every list.
 */
function rescoreLeads_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('leads_rescored_v4') === 'done') return { rescored: 0 };
  const L = API_TABS.job_leads.name;
  const checked = new Set(String(props.getProperty('leads_rescored_ids_v4') || '').split(',').filter(Boolean));
  const todo = readTab_(L).filter((r) => r.id && !/הוגש|לא רלוונטי/.test(String(r.status || '')) && !checked.has(String(r.id))).slice(0, LEADS_RESCORE_MAX);
  if (!todo.length) { props.setProperty('leads_rescored_v4', 'done'); return { rescored: 0 }; }
  const res = askGemini_(leadsPrompt_(todo.map((r) => ({ job_id: String(r.id), title: r.role, company: r.company, location: r.location }))), { json: true, maxTokens: 4000 });
  if (!res) return { rescored: 0, skipped: 'no_ai' };
  const arr = Array.isArray(res) ? res : (res.jobs || res.results || []);
  let dropped = 0;
  todo.forEach((r) => {
    const x = arr.find((y) => y && String(y.job_id) === String(r.id));
    if (!x || LEADS_FITS.indexOf(x.fit) < 0) return;   // try again next run
    checked.add(String(r.id));
    if (x.fit === 'לא מתאים' || leadTechMisfit_(r.role, r.role_desc)) { updateRow_(L, r.id, { status: 'לא רלוונטי', why: 'לא מתאים לקורות החיים · ' + sanitizeHe_(String(x.why || '')).slice(0, 300) }); completeLeadTask_(r); dropped++; }
    else updateRow_(L, r.id, { fit: x.fit, why: leadBoost_(x.score, r.role, r.role_desc) + ' · ' + sanitizeHe_(String(x.why || '')).slice(0, 400) });
  });
  props.setProperty('leads_rescored_ids_v4', [...checked].slice(-400).join(','));
  console.log('leads rescored', JSON.stringify({ checked: todo.length, dropped }));
  return { rescored: todo.length, dropped };
}

/**
 * Closed jobs: a LinkedIn lead that is still open in the tab (not applied, not dropped) is fetched once a day, at most LEADS_CLOSED_MAX per run.
 * 404/410 or "no longer accepting applications" → status 'לא רלוונטי' with the reason. Any error leaves the lead as is.
 */
const LEADS_CLOSED_MAX = 10;
const LEADS_CLOSED_RE = /No longer accepting applications|This job is no longer available|המשרה אינה זמינה עוד/i;
function closedLeads_() {
  const props = PropertiesService.getScriptProperties();
  const L = API_TABS.job_leads.name, t = today_();
  const todo = readTab_(L).filter((r) => r.id && !/הוגש|לא רלוונטי/.test(String(r.status || '')) && /^https:\/\/www\.linkedin\.com\/jobs\/view\/\d+\/?$/.test(String(r.link || '')) &&
    props.getProperty('lead_closed_chk_' + r.id) !== t).slice(0, LEADS_CLOSED_MAX);
  let closed = 0;
  todo.forEach((r) => {
    try {
      props.setProperty('lead_closed_chk_' + r.id, t);
      const res = UrlFetchApp.fetch(String(r.link), { muteHttpExceptions: true, followRedirects: false });
      const code = res.getResponseCode();   // a 3xx (e.g. to a login or other page) is "unknown": the lead stays
      let gone = code === 404 || code === 410;
      if (!gone && code === 200) gone = LEADS_CLOSED_RE.test(String(res.getContentText() || ''));
      if (!gone) return;
      const d = t.split('-');
      updateRow_(L, r.id, { status: 'לא רלוונטי', why: 'המשרה נסגרה (נבדק ' + d[2] + '.' + d[1] + ')' });
      completeLeadTask_(r);
      closed++;
    } catch (e) { /* leave it as is */ }
  });
  const ticked = tickClosedLeadTasks_();
  console.log('leads closed check', JSON.stringify({ checked: todo.length, closed, ticked }));
  return { checked: todo.length, closed, ticked };
}

function leadsForDigest_(sinceDay) {
  return readTab_(API_TABS.job_leads.name)
    .filter((r) => r.fit === 'מתאים מאוד' && !/לא רלוונטי|הוגש/.test(String(r.status || '')) && String(r.seen).slice(0, 10) >= String(sinceDay || ''))
    .map((r) => {
      const m = String(r.why || '').match(/^(\d{1,3})\s*·\s*([\s\S]*)$/);
      return { id: r.id, company: r.company, role: r.role, location: r.location, score: m ? +m[1] : 0, why: m ? m[2] : r.why, link: r.link, mail_link: r.mail_link };
    })
    .sort((a, b) => b.score - a.score);
}

// ---------- a lead that is no longer open: its Google Task ("להגיש …") is ticked ----------
const leadKey_ = (lead) => 'lead_' + String(lead.id || '').replace(/^li-/, '');
const leadTaskTitle_ = (lead) => 'להגיש: ' + lead.role + ' – ' + lead.company;
/** Ticks the task made for this lead (ensureTask_ key 'lead_<job id>'). Safe to call for any lead. */
function completeLeadTask_(lead) { return completeTask_(leadKey_(lead), leadTaskTitle_(lead)); }
/** A lead that became 'לא רלוונטי' / 'הוגש' before (e.g. closed a day ago) may still have an open task: tick up to 10 per run. */
function tickClosedLeadTasks_() {
  const props = PropertiesService.getScriptProperties();
  let n = 0;
  readTab_(API_TABS.job_leads.name).filter((r) => r.id && /הוגש|לא רלוונטי/.test(String(r.status || '')) && ['', 'done'].indexOf(String(props.getProperty('task_' + leadKey_(r)) || '')) < 0).slice(0, 10)
    .forEach((r) => { if (completeLeadTask_(r)) n++; });
  return n;
}
/** An application was added (the dashboard / Nika): the matching lead (same job id, or same company and role) is 'הוגש' and its task ticked. */
function markLeadsApplied_(company, role, jobId) {
  const L = API_TABS.job_leads.name;
  readTab_(L).filter((r) => !/הוגש|לא רלוונטי/.test(String(r.status || '')) &&
    ((jobId && String(r.id) === leadId_(jobId)) || (slug_(r.company) === slug_(company) && slug_(r.role) === slug_(role))))
    .forEach((r) => { updateRow_(L, r.id, { status: 'הוגש' }); completeLeadTask_(r); });
}

/* ===== more sources: job-alert mails from AllJobs, Drushim and JobMaster (the 'משרות' tab, then the same scoring as LinkedIn) ===== */
const JOB_BOARD_SENDERS = ['alljobs.co.il', 'drushim.co.il', 'jobmaster.co.il'];
const LEADS_DUP_DAYS = 14;   // the same company + a similar title within this many days is one lead
// key = the id prefix; id = ways to read the job id from the link; path = a job page without a readable id (then the id is a hash)
const JOB_BOARDS = [
  { key: 'aj', name: 'AllJobs', host: /alljobs\.co\.il/i, id: [/[?&]JobID=(\d+)/i, /\/Job\/(\d+)/i], path: /^\/(?:job|jobs|position)\b/i },
  { key: 'dr', name: 'Drushim', host: /drushim\.co\.il/i, id: [/\/job\/(\d+)/i, /[?&]jobid=(\d+)/i], path: /^\/job\b/i },
  { key: 'jm', name: 'JobMaster', host: /jobmaster\.co\.il/i, id: [/[?&](?:key|jobid|id)=(\w+)/i, /\/jobs\/(?:checknum\.asp\/)?(\d{5,})/i], path: /^\/jobs\/[^?]+/i },
];
const ALERT_GENERIC = /^(לכל|לצפייה|לצפיה|הצג|עוד|כל ה|הגש|להגש|לחצ|לעדכון|להסרה|view|see|show|more|apply|click|unsubscribe|manage|settings|הסר|ביטול|הגדרות|משרות נוספות)/i;
const ALERT_NOISE = /^(חדש!?|new!?|משרה חדשה|הגש|הגשת מועמדות|לצפייה|לחץ|התנתק|הסר|unsubscribe|משרה מלאה|משרה חלקית|full[- ]?time|part[- ]?time|היקף|דרגת|שכר|₪|\$|לפני \d|\d+\s*(שעות|ימים|days?|hours?)|התאמה|מספר משרה|פורסם|published)/i;

const decodeHtml_ = (s) => String(s).replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');
const hash32_ = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

/** The mail as a flat list of { text, href? }: html anchors (text + link) and the plain lines between them; or only plain lines. */
function alertItems_(html, plain) {
  const items = [];
  const lines = (frag) => decodeHtml_(frag.replace(/<(?:br|\/p|\/div|\/td|\/tr|\/li|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')).split(/\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (html && /<a\b/i.test(html)) {
    const src = String(html).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
    const re = /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let last = 0, m;
    while ((m = re.exec(src))) {
      lines(src.slice(last, m.index)).forEach((t) => items.push({ text: t }));
      items.push({ text: lines(m[2]).join(' '), href: decodeHtml_(m[1]) });
      last = re.lastIndex;
    }
    lines(src.slice(last)).forEach((t) => items.push({ text: t }));
    return items;
  }
  String(plain || html || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((l) => {
    const u = l.match(/https?:\/\/[^\s<>"')]+/);
    if (!u) { items.push({ text: l }); return; }
    const before = l.replace(u[0], '').replace(/[<>()\[\]:–\-\s]+$/, '').trim();
    const prev = items[items.length - 1];
    if (before) items.push({ text: before, href: u[0] });
    else if (prev && !prev.href) prev.href = u[0];   // the link on its own line belongs to the line above (the title)
    else items.push({ text: '', href: u[0] });
  });
  return items;
}

/** { board, id, link } for a link to one job on a supported board, else null. A redirect that carries the real address in url= is unwrapped. */
function alertLink_(href) {
  let h = String(href || '');
  const inner = h.match(/[?&](?:url|u|redirect|target)=(https?[^&]+)/i);
  try { h = decodeURIComponent(inner ? inner[1] : h); } catch (e) { if (inner) h = inner[1]; }
  const b = JOB_BOARDS.find((x) => x.host.test(h));
  if (!b) return null;
  let id = '';
  for (const re of b.id) { const m = h.match(re); if (m) { id = m[1]; break; } }
  if (!id && !b.path.test(h.replace(/^https?:\/\/[^/]+/, ''))) return null;   // a footer / settings / search link
  return { board: b, id, link: h.replace(/[?&]utm_[^&#]*/gi, '').replace(/^([^?]*?)&/, '$1?') };
}

/** Jobs in one alert mail: [{ jobId, title, company, location, link, source }]. Tolerant: whatever it cannot read is skipped, never thrown. */
function parseJobAlert_(html, plain) {
  const out = [], seen = new Set();
  let items = [];
  try { items = alertItems_(html, plain); } catch (e) { return out; }
  const clean = (t) => String(t || '').replace(/^(?:חברה|מיקום|company|location)\s*:\s*/i, '').replace(/\s+/g, ' ').trim();
  items.forEach((it, i) => {
    const lk = it.href && alertLink_(it.href);
    const title = clean(it.text);
    if (!lk || title.length < 3 || title.length > 120 || ALERT_GENERIC.test(title) || /^https?:/i.test(title)) return;
    const rest = [];
    for (let k = i + 1; k < items.length && rest.length < 2 && k <= i + 6; k++) {
      const n = items[k], nl = n.href && alertLink_(n.href), t = clean(n.text);
      if (nl && t && !ALERT_GENERIC.test(t) && !/^https?:/i.test(t)) break;   // the next job starts
      if (!t || nl || ALERT_NOISE.test(t) || ALERT_GENERIC.test(t) || t.length > 80 || /^https?:/i.test(t)) continue;
      rest.push(t);
    }
    const company = rest[0] || 'חברה חסויה';
    const id = lk.id || hash32_(slug_(company) + '|' + slug_(title));
    const jobId = lk.board.key + '-' + id;
    if (seen.has(jobId)) return;
    seen.add(jobId);
    out.push({ jobId, title, company, location: rest[1] || '', link: lk.link, source: lk.board.name });
  });
  return out;
}

/** 'li-123' for a LinkedIn job id (digits); every other id already carries its source prefix. */
const leadId_ = (jobId) => (/^\d+$/.test(String(jobId)) ? 'li-' : '') + jobId;
/** Source name of a job link, for the lead's 'source' column. */
function jobSource_(link) { const b = JOB_BOARDS.find((x) => x.host.test(String(link || ''))); return b ? b.name : 'LinkedIn'; }

// title words that carry no meaning when two titles are compared
const dupWords_ = (t) => String(t || '').toLowerCase().replace(/\(.*?\)|[-–|,.:;/'"׳״]/g, ' ').split(/\s+/)
  .filter((w) => w && !/^(a|an|the|of|and|for|in|at|job|jr|ו|את|של|מפתח\/ת|מפתח|מפתחת|תפקיד|משרת)$/.test(w));
/** The same job under another id / on another board: same company, similar title (shared words), both seen within LEADS_DUP_DAYS. */
function sameJob_(a, b) {
  if (slug_(a.company) !== slug_(b.company)) return false;
  const day = (x) => Date.parse(String(x.seen || '').slice(0, 10) + 'T12:00:00Z');
  if (a.seen && b.seen && Math.abs(day(a) - day(b)) > LEADS_DUP_DAYS * 864e5) return false;
  const x = dupWords_(a.title), y = dupWords_(b.title);
  if (!x.length || !y.length) return false;
  const inter = x.filter((w) => y.indexOf(w) >= 0).length;
  return inter / (x.length + y.length - inter) >= 0.6;
}
/** known: [{ job_id, seen, title, company }]; returns the entry that j (a new job) duplicates, or null. */
const findDupJob_ = (known, j) => known.find((k) => sameJob_(k, j)) || null;

/** adds: [{ jobId, link }] — each link joins the first copy's "links" note (' | ') in the 'משרות' tab and, if it is already a lead, in the lead. */
function addJobLinks_(adds) {
  if (!adds || !adds.length) return 0;
  const J = 'משרות', L = API_TABS.job_leads.name;
  ensureCol_(J, 'links');
  const jobs = readTab_(J), leads = readTab_(L);
  let n = 0;
  adds.forEach((a) => {
    const row = jobs.find((r) => String(r.job_id) === String(a.jobId));
    if (!row) return;
    const have = String(row.links || '').split(' | ').filter(Boolean);
    if (row.link && have.indexOf(String(row.link)) < 0) have.unshift(String(row.link));
    if (have.indexOf(a.link) >= 0) return;
    have.push(a.link);
    row.links = have.join(' | ');
    updateRow_(J, row.job_id, { links: row.links }); n++;
    const lead = leads.find((r) => String(r.id) === leadId_(a.jobId));
    if (lead) { ensureCol_(L, 'links'); updateRow_(L, lead.id, { links: row.links }); }
  });
  return n;
}
