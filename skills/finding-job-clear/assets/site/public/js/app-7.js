(() => {
  const el = (t, a = {}, ...k) => { const e = document.createElement(t); for (const [x, v] of Object.entries(a)) { if (x === 'class') e.className = v; else if (x === 'text') e.textContent = v; else e.setAttribute(x, v); } k.flat().forEach((c) => c != null && e.append(c)); return e; };
  const card = el('section', { class: 'jt-card jt-feed', id: 'feed', 'aria-label': 'עדכונים אוטומטיים מ-Gmail' });
  const status = el('span', { class: 'jt-note', text: 'טוען את העדכונים האוטומטיים…' });
  const mailsBox = el('div'), jobsBox = el('div');
  card.append(el('div', { class: 'jt-feed-head' }, el('h2', { class: 'jt-h', text: 'עדכונים אוטומטיים מ-Gmail' }), status),
    el('p', { class: 'jt-note', text: 'נאסף כל שעה על ידי סקריפט ב-Google, בלי Claude. מסומן "חדש" מה שעוד לא נכנס לדשבורד. הוא ייכנס לבד בריצה הבאה של הסקריפט.' }), mailsBox, jobsBox);
  const anchor = document.querySelector('.jt section.jt-replies-card') || document.querySelector('.jt-cv') || document.querySelector('.jt-head');
  (anchor && anchor.parentNode ? anchor.parentNode.insertBefore(card, anchor) : document.querySelector('.jt')?.append(card));

  const KIND_CLASS = { 'דחייה': 'k-bad', 'הצעה': 'k-good', 'ראיון': 'k-good', 'מטלה': 'k-warn', 'נצפה': 'k-warn' };
  let mails = null, jobs = null, last = null, err = null;
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9א-ת]/g, '');
  function rowsOf(payload) {
    const v = payload?.values || [];
    if (!v.length) return [];
    const [h, ...r] = v; return r.map((x) => Object.fromEntries(h.map((k, i) => [k, x[i] ?? ''])));
  }
  // "update now": runs the hourly script on demand (run_feed), then reads the data fresh
  const runBtn = el('button', { type: 'button', class: 'jt-refresh jt-feed-run', text: 'עדכון עכשיו' });
  const runMsg = el('span', { class: 'jt-note jt-feed-run-msg', role: 'status' });
  const runWhen = el('span', { class: 'jt-note jt-feed-run-when' });
  // the header row's action group: last-run time + the button, at the end of the row (left in RTL); wraps under the title on a phone
  const runBox = () => el('div', { class: 'jt-feed-actions' }, runMsg, runWhen, runBtn);
  const hhmm = (v) => { const d = new Date(v); return isNaN(d) ? '' : d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false }); };
  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true; runBtn.textContent = 'מעדכן…'; runMsg.textContent = '';
    try {
      const r = await window.SITE.action({ action: 'run_feed' });
      if (r && r.ok === false) throw new Error(r.error || 'failed');
      await window.dash.refresh();
      runMsg.textContent = '';
    } catch (e) {
      const code = String(e && e.message || e);
      runMsg.textContent = /too_soon/.test(code) ? 'עודכן הרגע, נסה שוב בעוד כמה דקות.' : /busy/.test(code) ? 'העדכון האוטומטי רץ כרגע, נסה שוב בעוד דקה.' : 'העדכון נכשל, נסה שוב.';
    }
    runBtn.disabled = false; runBtn.textContent = 'עדכון עכשיו';
  });
  function render() {
    if (err) { status.textContent = err; return; }
    if (!mails && !jobs) return;
    status.textContent = last ? 'עודכן לאחרונה ' + last : '';
    runWhen.textContent = last && hhmm(last) ? 'עודכן ' + hhmm(last) : '';
    const evs = (window.dash?.data('events').data) || [];
    const threads = new Set(evs.map((e) => e.thread_id).filter(Boolean));
    const archived = window.JT?.archivedThreads || new Set();
    const recent = (mails || []).filter((m) => m.kind !== 'אחר' && !archived.has(m.thread_id)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
    mailsBox.replaceChildren();
    if (recent.length) {
      const ul = el('ul', { class: 'jt-feed-list' });
      recent.forEach((m) => {
        const isNew = !threads.has(m.thread_id);
        const link = el('a', { href: window.safeHref(m.link), target: '_blank', rel: 'noopener noreferrer', text: m.subject || '(בלי נושא)' });
        ul.append(el('li', {}, el('span', { class: 'jt-feed-kind ' + (KIND_CLASS[m.kind] || ''), text: m.kind }),
          el('div', { class: 'jt-feed-main' }, el('b', {}, link), el('small', { text: [m.company, m.date, m.direction === 'יוצא' ? 'נשלח ממך' : ''].filter(Boolean).join(' · ') })),
          isNew ? el('span', { class: 'jt-feed-new', text: 'חדש' }) : el('span')));
      });
      mailsBox.append(el('div', { class: 'jt-feed-head' }, el('h3', { text: 'מיילים אחרונים על ההגשות' }), runBox()), ul);
    } else mailsBox.append(el('div', { class: 'jt-feed-head' }, el('p', { class: 'jt-note', text: 'אין מיילים חדשים על ההגשות בימים האחרונים.' }), runBox()));
    // new jobs are shown in one place only: "משרות שכדאי להגיש אליהן" (after Gemini's scoring, with the CV button)
    jobsBox.replaceChildren();
  }
  // site version: the hourly feed tabs (מיילים, משרות, סטטוס) arrive with /api/private/data
  window.dash?.onData(() => {
    const m = window.dash.data('mails'), j = window.dash.data('jobs');
    if (m.status === 'error') { err = 'לא הצלחתי לקרוא את העדכונים האוטומטיים.'; render(); return; }
    if (m.status !== 'ok') return;
    err = null; mails = m.data || []; jobs = j.data || [];
    const lr = window.dash.raw()?.status?.last_run; last = lr ? String(lr) : null;
    if (!mails.length && !jobs.length && !lr) err = 'עוד אין עדכונים אוטומטיים — הסקריפט ב-Google עדיין לא הופעל.';
    render();
  });
})();
