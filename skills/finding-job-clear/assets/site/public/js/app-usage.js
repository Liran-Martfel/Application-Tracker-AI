/* The Gemini meter under the KPIs: "Gemini היום: X/CAP (Apps Script) · Y/400 (האתר)". It is read once on load and
   every 5 minutes while the tab is visible (GET /api/private/usage). A part at 90% or more turns the line to the warning color. */
(function () {
  const el = document.getElementById('gemini-usage');
  if (!el || !window.SITE) return;
  const part = (u) => (u && Number.isFinite(u.used) && Number.isFinite(u.cap) ? u : null);
  async function load() {
    try {
      const j = await window.SITE.api('/api/private/usage');
      const a = part(j.apps_script), s = part(j.site_private), c = part(j.site_public);
      const bits = [];
      if (a) bits.push(a.used + '/' + a.cap + ' (Apps Script)');
      if (s) bits.push(s.used + '/' + s.cap + ' (האתר)');
      if (c) bits.push(c.used + '/' + c.cap + ' (צ׳אט ציבורי)');
      if (!bits.length) { el.hidden = true; return; }
      el.textContent = 'Gemini היום: ' + bits.join(' · ');
      el.classList.toggle('jt-warn', [a, s, c].some((u) => u && u.cap > 0 && u.used / u.cap >= 0.9));
      el.hidden = false;
    } catch (e) { el.hidden = true; }
  }
  load();
  setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5 * 60 * 1000);
})();
