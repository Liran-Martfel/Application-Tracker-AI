/* A CV file tailored to one job: one Gemini call returns the CV as JSON, the code checks it, and the file
   (Word .docx or a print view for PDF) is built here in the browser, with no outside library.
   Rules: Gemini may sharpen the wording of a line (short, result first, the ad's keywords, one style) but only with
   facts that are in the source lines it cites. Lines it did not change must be the owner's own lines word for word;
   a changed line may not bring a number, technology, title or date that is not in the CV, may not read as
   AI-written (app-cv-lint.js), and at most MAX_CHANGED lines change. Anything that fails goes back to the
   original line. The section order, bullet counts and the contact line are set by the code, not by the model.
   The source text is first repaired (normalizeHe): PDF extraction moves punctuation, mirrors brackets and glues headings.
   Pure functions (no DOM) so the node test can run them: window.CVFile. The dashboard wiring is in app-cv-ui.js. */
(function (root) {
  'use strict';
  const MAX_CHANGED = 20;
  const ORDER = ['summary', 'skills', 'projects', 'experience', 'education'];
  const HEADINGS = {
    en: { summary: 'Professional Summary', skills: 'Technical Skills', projects: 'Projects', experience: 'Experience', education: 'Education' },
    he: { summary: 'תקציר מקצועי', skills: 'כישורים מקצועיים', projects: 'פרויקטים', experience: 'ניסיון תעסוקתי', education: 'השכלה' },
  };
  const HEB = /[֐-׿]/;
  const lint = () => root.CVLint;

  // ---------- text helpers ----------
  // what counts as "the same line": quotes, dashes, bullets and spaces don't matter
  const norm = (s) => String(s == null ? '' : s).normalize('NFC')
    .replace(/[-•●▪◦·�‎‏‪-‮]/g, ' ')
    .replace(/[‘’‚‛`´׳]/g, "'").replace(/[“”„״]/g, '"')
    .replace(/[‐-―−]/g, '-').replace(/\s*-\s*/g, '-').replace(/\s*([,;:|])\s*/g, '$1 ')
    .replace(/\s+/g, ' ').trim();
  const cmp = (s) => norm(s).replace(/[.\s]+$/, '');
  const isHebrewText = (s) => { const t = String(s || ''); const he = (t.match(/[֐-׿]/g) || []).length, en = (t.match(/[A-Za-z]/g) || []).length; return he > en * 0.5; };

  // ---------- repairing a CV text that was extracted from a PDF (idempotent) ----------
  const HE_L = '֐-׿';
  const HEAD_SURE = ['תמצית מקצועית', 'תקציר מקצועי', 'השכלה וקורסים', 'השכלה והכשרה', 'ניסיון תעסוקתי', 'הסמכות וכישורים', 'כישורים מקצועיים', 'קורסים והסמכות',
    'Professional Summary', 'Work Experience', 'Professional Experience', 'Technical Skills', 'Education and Courses'];
  const HEAD_MAYBE = ['ניסיון מקצועי', 'שירות צבאי', 'השכלה', 'פרויקטים', 'פרויקטים אישיים', 'תמצית', 'תקציר'];   // also ordinary words: split only where a heading must be
  const reAlt = (a) => a.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|');
  const RE_SURE = new RegExp('(?<![' + HE_L + 'A-Za-z0-9])(' + reAlt(HEAD_SURE) + ')(?![' + HE_L + 'A-Za-z0-9])', 'gi');
  const RE_MAYBE = new RegExp('(^|[.:;!?)]\\s*|\\s)(' + reAlt(HEAD_MAYBE) + ')(?![' + HE_L + 'A-Za-z0-9])(?=\\s*(?:[.:;]\\s*)?(?:$|\\d|[A-Z]))', 'g');
  function normalizeHe(text) {
    return String(text == null ? '' : text).split(/\r?\n/).map((raw) => {
      let t = raw;
      // headings glued to the text before / after them go to their own lines
      t = t.replace(RE_SURE, '\n$1\n');
      t = t.replace(RE_MAYBE, (m, pre, h, off, str) => {
        const atEnd = !str.slice(off + m.length).trim();
        return pre === '' || /[.:;!?)]/.test(pre) || !atEnd ? pre.replace(/\s+$/, '') + '\n' + h + '\n' : m;
      });
      // "2025 – :היום" → "2025 – היום:"
      t = t.replace(/(\d{4}\s*[–-]\s*)([:.,;])\s*(היום|הווה|כיום|Present|Now)/g, '$1$3$2');
      // in this source a . , : ; ! ? that belongs at the END of a Hebrew word is printed at the START of that same word:
      // "ההגנה .האווירית מפתח" → "ההגנה האווירית. מפתח", "עצמאית ,גבוהה" → "עצמאית גבוהה,", ":ספריות" → "ספריות:"
      t = t.replace(/(^|[ \t(])([.,:;!?])(?=[֐-׿])([֐-׿"'׳״]+)/g, '$1$3$2');
      // a lone mark after a space ("ML .") sticks to the word before it
      t = t.replace(/(\S)[ \t]+([.,:;!?])(?=[ \t]|$)/g, '$1$2');
      // "-ב Python" → "ב-Python" (also ו ל מ ה כ ש)
      t = t.replace(/(^|[\s(])-([והבלמשכ])[ \t]+(?=[A-Za-z0-9])/g, '$1$2-');
      // mirrored brackets: ")(בהצטיינות" → "(בהצטיינות)", "( 400 + )שעות" → "(400+ שעות)", ")אנגלית/(עברית" → "(עברית/אנגלית)"
      t = t.replace(/\)\(([^\s()/]+)/g, '($1)');
      t = t.replace(/\(\s*(\d[\d,.]*)\s*(\+?)\s+\)([֐-׿]+)/g, '($1$2 $3)');
      t = t.replace(/\)([^\s()/]+)\/\(([^\s()]+)/g, '($1/$2)');
      const parts = t.split('\n').map((x) => x.replace(/[ \t]+/g, ' ').trim());
      return (parts.length > 1 ? parts.filter(Boolean) : parts).join('\n');
    }).join('\n');
  }

  /** The CV text as numbered lines (L1, L2, …) for the model; bullet marks removed. */
  function numberLines(text) {
    return normalizeHe(text).split(/\r?\n/).map((l) => l.replace(/^[\s-•●▪◦·\-*–—>●]+/, '').replace(/\s+/g, ' ').trim())
      .filter(Boolean).map((t, i) => ({ id: 'L' + (i + 1), text: t }));
  }

  // ---------- reading the original without the model (fallback, and the summary to fall back to) ----------
  const SECTION_RE = [
    ['summary', /summary|profile|about me|objective|תקציר|פרופיל|על עצמי|אודות|תמצית/i],
    ['skills', /skills|technolog|tools|stack|certification|languages|כישורים|מיומנויות|טכנולוגיות|כלים|הסמכות|שפות/i],
    ['projects', /project|פרויקט/i],
    ['experience', /experience|employment|work history|military|career|ניסיון|תעסוקה|שירות צבאי|צבאי/i],
    ['education', /education|training|academic|studies|השכלה|לימודים|הכשרה/i],
  ];
  const CONTACT_RE = /@|https?:|www\.|linkedin|github|(?:\+972[-\s]?|\b0)\d{1,2}[-\s]?\d{3}[-\s]?\d{4}\b/i;
  function headingOf(line) {
    const t = line.trim();
    if (/הצטיינות|^סיום\s|with honou?rs/i.test(t)) return null;   // "סיום לימודים בהצטיינות" is a line of a degree, not a heading
    if (t.length > 60 || /[.!?]$/.test(t)|| t.split(/\s+/).length > 8 || /:\s*\S/.test(t)) return null;
    for (const [k, re] of SECTION_RE) if (re.test(t)) return k;
    return null;
  }
  const YEAR_RANGE = /(?:19|20)\d{2}\s*[–-]\s*(?:(?:19|20)\d{2}|היום|הווה|כיום|present|now|current)/i;
  const headerLike = (t) => YEAR_RANGE.test(t) && t.split(/\s+/).length <= 18 && !/[.!?]$/.test(t.trim());
  /** Best-effort structure of the original text (used when Gemini's answer can't be used). */
  function parseOriginal(text) {
    const raw = normalizeHe(text).split(/\r?\n/);
    const lines = numberLines(text);
    const bulleted = new Set();
    let k = 0;
    raw.forEach((r) => { const t = r.replace(/^[\s-•●▪◦·\-*–—>●]+/, '').replace(/\s+/g, ' ').trim(); if (!t) return; if (/^\s*[-•●▪◦·\-*●>]/.test(r)) bulleted.add(lines[k].id); k++; });
    const cv = { headline: null, summary: [], skills: [], projects: [], experience: [], education: [], missing: [], soft: [] };
    let sec = null, header = [];
    const L = (l) => ({ text: l.text, src: [l.id], changed: false });
    for (const l of lines) {
      const h = headingOf(l.text);
      if (h) { sec = h; continue; }
      if (!sec) { header.push(l); continue; }
      if (sec === 'education' && CONTACT_RE.test(l.text)) continue;   // contact details never belong to the education section
      if (sec === 'summary') cv.summary.push(L(l));
      else if (sec === 'skills') cv.skills.push(L(l));
      else {
        const list = cv[sec];
        const cont = list.length && /^[a-z(]/.test(l.text) && !bulleted.has(l.id);
        if (cont) { const e = list[list.length - 1]; const last = e.bullets.length ? e.bullets[e.bullets.length - 1] : e.title; if (last) { last.text += ' ' + l.text; last.src.push(l.id); continue; } }
        // an entry header is a line without a bullet mark; when the text has no bullet marks at all, a short line with a year range is the header
        const isBullet = bulleted.size ? bulleted.has(l.id) : !headerLike(l.text);
        if (isBullet && list.length) list[list.length - 1].bullets.push(L(l));
        else if (!isBullet) list.push({ title: L(l), bullets: [] });
        else list.push({ title: null, bullets: [L(l)] });
      }
    }
    // the header: the line that is not the name / contacts is the headline
    const head = header.find((l) => !/@|\d{3}[-\s]?\d{3,}|github|linkedin|\|/i.test(l.text) && l.text.split(/\s+/).length <= 8);
    if (head) cv.headline = L(head);
    return cv;
  }

  // ---------- the prompt ----------
  function buildPrompt({ cvText, lang, job, ask, name }) {
    const lines = numberLines(cvText);
    const L = lang === 'he' ? 'Hebrew' : 'English';
    const system = [
      `You tailor ${name}'s CV to one job and really improve it. You EDIT his CV with his own facts: you may reword a line to make it short and sharp, but every fact must come from the source lines you cite. It must still sound like him, plain and specific.`,
      'RULES (all of them are checked by code; a line that breaks one is thrown away and his original line is used):',
      '1. Improve the wording, do not just reorder. Reword a line so that it is concise (cut filler, one idea per line), starts with the achievement or the result when the source has one, and uses the exact keywords of the job ad where the CV already says the same thing (the ad says "machine learning", the CV says "למידת מכונה": use the ad\'s term). Lines that are already good stay word for word. Every output line lists the "src" ids of the CV lines it comes from; a line without a source is thrown away (only the summary may be new text, built from the lines it lists).',
      '2. Never add a fact that is not in the source lines: no new number, result, percentage, technology, tool, job title, degree, employer, date or responsibility. A keyword from the job ad may appear only if the CV already says it. Rewording keeps every number and tool of the line. If the job asks for something the CV does not show, put it in "missing" and do not add it.',
      '3. ONE style in all bullets of the CV, the same as the original CV: noun phrases ("ניהול צוות", "Team management", "בניית מערכת …") or first person past ("הובלתי", "Led"); never mix the two. Where a bullet has a result, put the result first. Do not force one template on every bullet.',
      '4. Military service: shorten and sharpen like any other role, with the same facts only. Standard headings only (the code writes them).',
      '5. Plain, specific wording. Never use: leverage, spearheaded, seamless, passionate, dynamic, cutting-edge, robust, synergy, utilize, delve, innovative, results-driven, proven track record, fast-paced, game-changer, harness, empower, elevate, "in today\'s", testament, pivotal, meticulous, data-driven, foster, showcase, crafted; in Hebrew never: "בעל מוטיבציה גבוהה", "יכולת למידה עצמית גבוהה", "תודעת שירות גבוהה", "חשיבה מחוץ לקופסה", "סינרגיה", "מוביל שינוי", "חדשני", "דינמי", "בעל תשוקה", "יצירתיות" (only the "soft_skills" list may hold the noun phrase "חשיבה יצירתית"). No em dash (—), no en dash (–) except inside a date range, no emoji, no chains of three adjectives.',
      '6. Sections (the code puts them in this order): summary, skills (grouped lines like "Languages: Python, SQL"), projects, experience (newest first), education. Latest role: 3-5 bullets. Older roles: 2-3 bullets. Projects: 1-3 bullets each. It must fit one A4 page, so leave out weaker bullets rather than adding. No contact line, address, ID number, age or marital status (the code adds the contact line).',
      `7. Write in ${L}, the language of the CV text. Keep his spelling of names, technologies and dates.`,
      '8. NEVER state the same duty, tool or result twice anywhere in the CV (not twice in one role, not in two roles, not in the summary and a bullet). If two lines say the same thing, keep the stronger one for this job and drop the other.',
      '9. The summary is ONE block of 2-3 sentences: the years of experience, the domain, the target role and real results. Objective facts only, no character traits or self-description ("בעל תשוקה", "יכולת למידה עצמאית", "יצירתיות", "passionate", "creative" are forbidden). It never repeats a bullet. If the CV has a summary / תמצית / תקציר paragraph anywhere, that paragraph is the source of the summary: cite its lines in "src". Never output two summaries.',
      '9b. Skills: at most 5 lines, grouped by kind (languages, libraries, tools, spoken languages…), each item once in the whole CV. Education: short entries only: institution, degree or program, years, honors; the course modules as ONE short line. Education never contains a phone, email, link or another section.',
      '10. Return only the lines you keep, in reverse chronological order (newest first), and do not add any line that is not derived from a src line (the summary is the only exception). The whole CV must fit one page (about 450 words at most): leave out weaker lines rather than shrinking.',
      '11. Every experience entry keeps its header line (role, organisation, years) and every education entry its institution, program or degree and years: put it in "title" exactly as in the CV. Honors ("בהצטיינות") stay under their degree. Do not drop a project or the certifications line that is in the CV; to save space drop the weakest bullets, never a header. Keep the CV\'s own casing of English terms ("Machine Learning", not "machine learning").',
      `12. "soft_skills": ONE short list, at most 7 items, short ${lang === 'he' ? 'Hebrew nouns (e.g. חשיבה אנליטית, חשיבה פיננסית, חשיבה יצירתית, הובלת צוותים, הדרכה)' : 'noun phrases (e.g. Analytical thinking, Financial thinking, Team leadership, Training)'}, not sentences and not self-praise. Infer them ONLY from the ORIGINAL CV lines above, with evidence: each item cites in "src" the CV line(s) that prove it (troubleshooting or systems analysis: analytical thinking; financial consulting: financial thinking; building a knowledge base or a training program: creative thinking / training; commanding people: team leadership). Prefer the traits the job ad asks for. An item without a supporting src line is thrown away by the code.`,
      '',
      'Return JSON only, in this shape:',
      '{"headline": L or null, "summary": [L, ...], "skills": [L, ...], "soft_skills": [{"text": "...", "src": ["L7"]}, ...], "projects": [{"title": L, "bullets": [L, ...]}], "experience": [{"title": L, "bullets": [L, ...]}], "education": [{"title": L, "bullets": [L, ...]}], "missing": ["a job requirement the CV does not show", ...]}',
      'where L is {"text": "...", "src": ["L12"], "changed": false}.',
      '- "src": the ids of the CV lines this line comes from (a line that was wrapped may span two ids; a summary sentence lists the lines it is based on).',
      '- "changed": true only when the text is not exactly the source text.',
      '- A title is the role or project name with the place and dates, exactly as in the CV.',
    ].join('\n');
    const prompt = [
      ...(job || []),
      ask ? `What I want: ${ask}` : '',
      `CV language: ${L}`,
      '',
      'MY CV (one line per id):',
      ...lines.map((l) => `${l.id}: ${l.text}`),
    ].filter((x, i) => x !== '' || i > 0).join('\n');
    return { system, prompt, lines };
  }

  function buildFixPrompt(problems, cvText) {
    const system = 'You fix single lines of a CV. Keep every fact of the source line, add nothing new, use plain human wording, no em dash, no en dash outside a date range, no emoji, no cliché words. If a line cannot be fixed, return the source text exactly. Return JSON only: {"fixes":[{"key":"...","text":"..."}]}';
    const prompt = [
      'These changed lines broke the CV rules. Rewrite only these lines.',
      JSON.stringify(problems.map((p) => ({ key: p.key, text: p.text, source: p.old, problems: p.reasons }))),
      '',
      'The CV, for facts (nothing outside it may be added):',
      String(cvText || '').slice(0, 9000),
    ].join('\n');
    return { system, prompt };
  }

  const parseJSON = (s) => { if (s && typeof s === 'object') return s; const t = String(s || ''); try { return JSON.parse(t); } catch (e) { /* fall through */ } const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { /* none */ } } return null; };

  // ---------- the model's answer → the CV model ----------
  function asLine(x) {
    if (x == null) return null;
    if (typeof x === 'string') return x.trim() ? { text: x.trim(), src: [], changed: true } : null;
    const text = String(x.text || '').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const src = (Array.isArray(x.src) ? x.src : x.src ? [x.src] : []).map(String).filter((s) => /^L\d+$/.test(s));
    return { text, src, changed: x.changed === true || x.changed === 'true' || x.changed === 1 };
  }
  function fromModel(data) {
    if (!data || typeof data !== 'object') return null;
    const list = (a) => (Array.isArray(a) ? a : []).map(asLine).filter(Boolean);
    const entries = (a) => (Array.isArray(a) ? a : []).map((e) => (e && typeof e === 'object' && !('text' in e) ? { title: asLine(e.title), bullets: list(e.bullets) } : { title: asLine(e), bullets: [] })).filter((e) => e.title || e.bullets.length);
    const cv = { headline: asLine(data.headline), summary: list(data.summary), skills: list(data.skills), projects: entries(data.projects), experience: entries(data.experience), education: entries(data.education), missing: (Array.isArray(data.missing) ? data.missing : []).map(String).filter(Boolean).slice(0, 8),
      soft: (Array.isArray(data.soft_skills) ? data.soft_skills : []).map(asLine).filter(Boolean).map((l) => ({ text: l.text, src: l.src })) };
    const n = cv.summary.length + cv.skills.length + cv.projects.length + cv.experience.length + cv.education.length;
    return n ? cv : null;
  }

  /** Every line of the CV model with a key, in reading order: [{ key, sec, kind, line, entry }]. */
  function walk(cv) {
    const out = [];
    if (cv.headline) out.push({ key: 'headline', sec: 'headline', kind: 'headline', line: cv.headline });
    cv.summary.forEach((l, i) => out.push({ key: `summary.${i}`, sec: 'summary', kind: 'summary', line: l }));
    cv.skills.forEach((l, i) => out.push({ key: `skills.${i}`, sec: 'skills', kind: 'skill', line: l }));
    for (const s of ['projects', 'experience', 'education']) cv[s].forEach((e, i) => {
      if (e.title) out.push({ key: `${s}.${i}.title`, sec: s, kind: 'title', line: e.title, entry: e });
      e.bullets.forEach((l, j) => out.push({ key: `${s}.${i}.b.${j}`, sec: s, kind: 'bullet', line: l, entry: e }));
    });
    return out;
  }

  // ---------- facts ----------
  const TECH = new Set(('python sql java javascript typescript node node.js react angular vue docker kubernetes k8s aws azure gcp linux git github gitlab spark kafka airflow ' +
    'tableau excel pandas numpy tensorflow pytorch keras langchain llamaindex rag llm llms nlp opencv fastapi flask django streamlit mongodb postgres postgresql mysql redis ' +
    'terraform jenkins html css c++ c# scala matlab looker snowflake bigquery databricks hadoop jira agile scrum graphql api apis microservices etl mlops devops sap ' +
    'salesforce n8n zapier openai gpt chatgpt claude gemini huggingface transformers pinecone selenium playwright cypress jest powershell bash rest sklearn scikit-learn ' +
    'svm svc cnn rnn lstm ann bert yolo xgboost lightgbm shap spacy nltk ollama copilot cursor jupyter colab render vercel cloudflare firebase supabase oracle sqlite ' +
    'power bi powerbi qa automation devsecops crm erp saas b2b ci/cd cicd tcp/ip networking cisco windows macos').split(' '));
  const TITLES_EN = ['senior', 'lead', 'leader', 'manager', 'head', 'director', 'principal', 'architect', 'chief', 'cto', 'ceo', 'vp', 'phd', 'ph.d', 'bachelor', 'master',
    'b.sc', 'bsc', 'm.sc', 'msc', 'b.a', 'm.a', 'mba', 'degree', 'certified', 'certificate', 'expert', 'specialist', 'consultant', 'founder', 'co-founder', 'owner', 'officer', 'captain', 'major', 'lieutenant'];
  const TITLES_HE = ['בכיר', 'בכירה', 'ראש צוות', 'מנהל', 'מנהלת', 'מנכ"ל', 'סמנכ"ל', 'ארכיטקט', 'תואר', 'דוקטורט', 'מומחה', 'מומחית', 'מוסמך', 'הסמכה', 'יועץ', 'מייסד', 'קצין', 'קצינה', 'סרן', 'רס"ן', 'סגן'];
  const HE_PREFIX = /^[והבלמשכ]{1,2}/;
  const latinTokens = (s) => (String(s).toLowerCase().match(/[a-z0-9][a-z0-9+#./-]*[a-z0-9+#]|[a-z0-9]/g) || []).map((t) => t.replace(/[./-]+$/, ''));

  function factIndex(origText) {
    const n = norm(origText);
    const lower = n.toLowerCase();
    const toks = new Set(latinTokens(lower));
    // the parts of compound tokens count too: "fast-api" / "fastapi", "scikit-learn" / "learn"
    [...toks].forEach((t) => t.split(/[./-]/).forEach((p) => p && toks.add(p)));
    const nums = new Set((n.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => x.replace(',', '.')));
    const heWords = new Set((n.match(/[֐-׿"'׳״]+/g) || []).flatMap((w) => [w, w.replace(HE_PREFIX, '')]));
    return { lower, toks, nums, heWords, squashed: lower.replace(/[\s.-]/g, '') };
  }
  const hasTok = (idx, t) => {
    const x = t.toLowerCase().replace(/[.,]+$/, '');
    if (!x) return true;
    if (idx.toks.has(x) || idx.toks.has(x.replace(/s$/, '')) || idx.toks.has(x + 's')) return true;
    if (x.length >= 3 && idx.squashed.includes(x.replace(/[\s.-]/g, ''))) return true;   // "FastAPI" vs "Fast API"
    return false;
  };

  /** Facts in a changed line that the original CV does not have: numbers, technologies, names, titles. */
  function newFacts(text, idx, lang) {
    const t = norm(text);
    const bad = new Set();
    for (const m of t.matchAll(/\d+(?:[.,]\d+)?/g)) { const v = m[0].replace(',', '.'); if (!idx.nums.has(v)) bad.add(m[0]); }
    const re = /[A-Za-z][A-Za-z0-9+#./-]*[A-Za-z0-9+#]|[A-Za-z]/g;
    let m;
    while ((m = re.exec(t))) {
      const w = m[0].replace(/[./-]+$/, '');
      const before = t.slice(0, m.index).replace(/\s+$/, '');
      const start = !before || /[.:;!?|(•\-"]$/.test(before);
      const inner = /[A-Z]/.test(w.slice(1)) || /\d/.test(w) || /[+#]/.test(w);
      const cap = /^[A-Z]/.test(w) && !start;
      const factLike = lang === 'he' || inner || cap || TECH.has(w.toLowerCase()) || TITLES_EN.includes(w.toLowerCase());
      if (factLike && w.length > 1 && !hasTok(idx, w)) bad.add(w);
    }
    // two-word technologies that are lower-case in running text
    for (const p of ['power bi', 'machine learning', 'deep learning', 'computer vision', 'data science', 'ci/cd', 'hugging face', 'unit tests', 'project management', 'team lead'])
      if (t.toLowerCase().includes(p) && !idx.lower.includes(p)) bad.add(p);
    if (lang === 'he') {
      for (const w of TITLES_HE) {
        if (new RegExp('(^|[^֐-׿])[והבלמשכ]{0,2}' + w.replace(/"/g, '["״]') + '($|[^֐-׿])').test(t) && !idx.lower.includes(w)) bad.add(w);
      }
    }
    return [...bad];
  }

  // "edit, don't rewrite": most of the words of a changed line must already be in the CV
  const STOP_EN = new Set('the and for with from into that this then than have has had was were are been being which while when where also more most such their there over under about after before using used use per via its his her our your they them other into onto across each both only very just well'.split(' '));
  const STOP_HE = new Set('של את על עם גם כל אשר הוא היא הם הן זה זו אלה כדי בין לפי מול תוך אחרי לפני יותר מאוד רק עוד שלא אבל כמו'.split(' '));
  function novelty(text, idx, lang) {
    const t = norm(text).toLowerCase();
    const en = (t.match(/[a-z][a-z-]{3,}/g) || []).filter((w) => !STOP_EN.has(w));
    const he = (t.match(/[֐-׿"'׳״]{3,}/g) || []).map((w) => w.replace(HE_PREFIX, '')).filter((w) => w.length >= 3 && !STOP_HE.has(w));
    const stem = (w) => w.replace(/(ing|ed|es|s|ly)$/, '');
    const words = [...en, ...he];
    if (!words.length) return 0;
    const known = words.filter((w) => (HEB.test(w) ? idx.heWords.has(w) || idx.lower.includes(w) : idx.lower.includes(stem(w)) || idx.toks.has(w)));
    return 1 - known.length / words.length;
  }

  // ---------- the CV's own casing of English terms ("Machine Learning" stays, never "machine learning") ----------
  function termsOf(text, lang) {
    const m = new Map();
    const add = (w) => { const k = w.toLowerCase(); if (!m.has(k)) m.set(k, w); };
    const t = String(text || '');
    // a Capitalized phrase counts when it is not at the start of a line or sentence (there any word is capitalized)
    for (const x of t.matchAll(/\b[A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+)+\b/g)) { const line = t.slice(0, x.index).split('\n').pop().replace(/^[\s\-•*–]+/, ''); if (line && !/[.!?:]\s*$/.test(line)) add(x[0]); }
    for (const x of t.matchAll(/[A-Za-z][A-Za-z0-9+#.]*[A-Za-z0-9+#]/g)) { const w = x[0]; if (/[A-Z]/.test(w.slice(1)) || (lang === 'he' && /^[A-Z]/.test(w))) add(w); }
    return [...m.values()].sort((a, b) => b.length - a.length);
  }
  function recase(text, terms) {
    let t = String(text);
    for (const w of terms || []) t = t.replace(new RegExp('(?<![A-Za-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ \t]+/g, '\\s+') + '(?![A-Za-z0-9])', 'gi'), w);
    return t;
  }

  // ---------- checking a CV model against the original ----------
  /** Marks each line; returns the problems of changed lines: [{ key, sec, text, old, reasons:[en], msgs:[he] }]. */
  function check(cv, ctx) {
    const { origNorm, idx, byId, lang } = ctx;
    const items = walk(cv);
    const problems = [];
    for (const it of items) {
      const l = it.line;
      if (l.changed && ctx.terms && ctx.terms.length) l.text = recase(l.text, ctx.terms);
      l.old = l.src.map((id) => byId.get(id)).filter(Boolean).join(' ');
      const same = cmp(l.text) && origNorm.includes(cmp(l.text));
      // "unchanged" must be his line word for word (and not a cut-down piece of it)
      if (!l.changed && (!same || (l.old && cmp(l.text).length < 0.6 * cmp(l.old).length))) l.changed = true;
      if (l.changed && l.old && cmp(l.old) === cmp(l.text)) l.changed = false;
      if (l.changed && !l.old && same && it.kind !== 'summary') l.changed = false;
      if (!l.changed) continue;
      const reasons = [], msgs = [];
      // only the summary may be written without a source line
      if (!l.old && it.kind === 'bullet') { reasons.push('a line that is not derived from a CV line'); msgs.push('שורה שלא נגזרת משורה בקורות החיים'); }
      const facts = newFacts(l.text, idx, lang);
      if (facts.length) { reasons.push('new facts not in the CV: ' + facts.join(', ')); msgs.push('עובדות שלא בקורות החיים: ' + facts.join(', ')); }
      const nov = novelty(l.text, idx, lang);
      // rewording is allowed (the fact checks above and the AI-tell linter still apply); only a line made mostly of words the CV never uses is out
      if (nov > (it.kind === 'summary' || it.kind === 'headline' ? 0.75 : l.old ? 0.65 : 0.4)) { reasons.push('new content instead of rewording (too many words that are not in the CV)'); msgs.push('תוכן חדש במקום ניסוח מחדש'); }
      for (const f of lint().lintLine(l.text, lang)) { reasons.push(f.code + (f.word ? ' "' + f.word + '"' : '')); msgs.push(f.msg); }
      if (it.kind === 'skill' && l.old) {
        // a skills line may be reordered or trimmed, never get new items
        const items0 = new Set(latinTokens(l.old)), extra = latinTokens(l.text).filter((x) => !items0.has(x) && !hasTok(idx, x));
        if (extra.length) { reasons.push('new skills: ' + extra.join(', ')); msgs.push('כישורים חדשים: ' + extra.join(', ')); }
      }
      if (reasons.length) problems.push({ key: it.key, sec: it.sec, text: l.text, old: l.old, reasons, msgs });
    }
    // the whole document: the same sentence / phrase / tool twice, a summary that restates a bullet.
    // Only a CHANGED line can be blamed here (his own lines are never rewritten; the dedupe in enforce() drops repeats of those).
    const byKey = new Map(items.map((it) => [it.key, it]));
    const docLines = items.filter((it) => it.kind === 'summary' || it.kind === 'bullet').map((it) => ({ key: it.key, text: it.line.text, sec: it.sec, entry: it.entry ? cv[it.sec].indexOf(it.entry) : 0 }));
    for (const f of lint().lintDocument(docLines, lang)) {
      for (const k of f.keys) {
        const it = byKey.get(k);
        if (!it || !it.line.changed) continue;
        let p = problems.find((x) => x.key === k);
        if (!p) { p = { key: k, sec: it.sec, text: it.line.text, old: it.line.old, reasons: [], msgs: [] }; problems.push(p); }
        p.reasons.push('repeats something already in the CV: ' + f.code + (f.word ? ' "' + f.word + '"' : '')); p.msgs.push(f.msg);
      }
    }
    return problems;
  }

  function applyFixes(cv, fixes) {
    const map = new Map(walk(cv).map((it) => [it.key, it.line]));
    for (const f of Array.isArray(fixes) ? fixes : []) {
      const l = map.get(String(f && f.key));
      const t = String((f && f.text) || '').replace(/\s+/g, ' ').trim();
      if (l && t) { l.text = t; l.changed = true; }
    }
  }

  /** Lines that still fail go back to the original (or are dropped when there is no original). */
  function revert(cv, keys, why, rejected) {
    const set = new Set(keys);
    const drop = new Set();
    for (const it of walk(cv)) {
      if (!set.has(it.key)) continue;
      const l = it.line;
      rejected.push({ key: it.key, sec: it.sec, text: l.text, old: l.old, why: why(it.key) });
      if (l.old) { l.text = l.old; l.changed = false; l.reverted = true; } else drop.add(l);
    }
    if (!drop.size) return;
    if (cv.headline && drop.has(cv.headline)) cv.headline = null;
    cv.summary = cv.summary.filter((l) => !drop.has(l));
    cv.skills = cv.skills.filter((l) => !drop.has(l));
    for (const s of ['projects', 'experience', 'education']) cv[s].forEach((e) => { if (e.title && drop.has(e.title)) e.title = null; e.bullets = e.bullets.filter((l) => !drop.has(l)); });
  }

  // ---------- the fixed CV rules ----------
  const yearOf = (s) => { const t = String(s || ''); if (/present|today|now|current|היום|כיום|הווה|עד היום/i.test(t)) return 9999; const ys = (t.match(/(19|20)\d{2}/g) || []).map(Number); return ys.length ? Math.max(...ys) : -1; };
  /** Nothing twice: a bullet that repeats an earlier bullet (token Jaccard >= 0.6 or a shared 4-word phrase) goes; a summary sentence
   *  that restates a bullet goes (the bullet stays); skills items are listed once across all skills lines. */
  function dedupe(cv, dropped) {
    const sim = lint().similar;
    const kept = [];   // the texts kept so far, bullets first (projects, then experience), so a summary copy loses to the bullet
    for (const s of ['projects', 'experience']) cv[s].forEach((e) => {
      e.bullets = e.bullets.filter((b) => {
        if (kept.some((k) => sim(k, b.text))) { dropped.push({ text: b.text, why: 'duplicate' }); return false; }
        kept.push(b.text); return true;
      });
    });
    // summary: sentence by sentence, but never empty the summary
    const cutSentences = (t) => String(t).split(/(?<=[.!?])\s+/).filter(Boolean);
    const total = cv.summary.reduce((a, l) => a + cutSentences(l.text).length, 0);
    let left = total;
    const sum = [];
    cv.summary.forEach((l) => {
      const ss = cutSentences(l.text), keep = [];
      ss.forEach((sn) => {
        const rep = left > 1 && (kept.some((k) => sim(k, sn)) || sum.some((k) => sim(k, sn)));
        if (rep) { dropped.push({ text: sn, why: 'duplicate' }); left--; } else { keep.push(sn); sum.push(sn); }
      });
      if (keep.length === ss.length) return;
      if (keep.length) { l.text = keep.join(' '); l.changed = true; }
      else l.drop = true;
    });
    cv.summary = cv.summary.filter((l) => !l.drop);
    // skills: split the items of each line (commas outside brackets); each item once, case-insensitive
    const seen = new Set();
    cv.skills = cv.skills.filter((l) => {
      const m = l.text.match(/^([^:]{2,40}:\s*)?(.+)$/);
      const head = (m && m[1]) || '', parts = [];
      let depth = 0, cur = '';
      for (const ch of m ? m[2] : l.text) {
        if (ch === '(') depth++; else if (ch === ')') depth = Math.max(0, depth - 1);
        if ((ch === ',' || ch === '،') && !depth) { parts.push(cur); cur = ''; } else cur += ch;
      }
      parts.push(cur);
      const items = parts.map((x) => x.trim()).filter(Boolean);
      const fresh = items.filter((x) => { const k = x.toLowerCase().replace(/[.\s]+$/, ''); if (seen.has(k)) return false; seen.add(k); return true; });
      if (fresh.length === items.length) return true;
      if (!fresh.length) { dropped.push({ text: l.text, why: 'duplicate' }); return false; }
      dropped.push({ text: items.filter((x) => !fresh.includes(x)).join(', '), why: 'duplicate' });
      l.text = head + fresh.join(', '); l.changed = true; return true;
    });
  }
  /** The structure of the source stays: every entry keeps its header line (role, organisation, years / institution, degree, years),
   *  and an entry (project, role, degree) the model left out comes back. The page budget then trims bullets, never headers. */
  const yearsOf = (s) => new Set(String(s || '').match(/(?:19|20)\d{2}/g) || []);
  const cloneLine = (l) => ({ ...l, src: [...l.src] });
  function restoreStructure(cv, origCv, dropped) {
    if (!origCv) return;
    for (const s of ['projects', 'experience', 'education']) {
      const used = new Set();
      const ids = (e) => new Set([...(e.title ? e.title.src : []), ...e.bullets.flatMap((b) => b.src)]);
      for (const oe of origCv[s]) {
        if (!oe.title) { const have0 = new Set(cv[s].flatMap((e) => [...ids(e)])), bl0 = oe.bullets.filter((b) => !b.src.some((x) => have0.has(x))).map(cloneLine); if (bl0.length) cv[s].push({ title: null, bullets: bl0 }); continue; }
        const oids = ids(oe), titleId = oe.title.src[0];
        let best = null, bestScore = 0;
        cv[s].forEach((e, i) => {
          if (used.has(i)) return;
          const score = (e.title && e.title.src.includes(titleId) ? 100 : 0) + [...ids(e)].filter((x) => oids.has(x)).length;
          if (score > bestScore) { best = i; bestScore = score; }
        });
        if (best == null) {
          // the whole entry is missing: it comes back with its own lines (the caps and the page budget trim the bullets)
          // (lines that are already used anywhere in this section are not repeated)
          const have = new Set(cv[s].flatMap((e) => [...ids(e)]));
          if (oe.title.src.some((x) => have.has(x))) continue;
          const bl = oe.bullets.filter((b) => !b.src.some((x) => have.has(x))).map(cloneLine);
          if (!bl.length && !headerLike(oe.title.text)) continue;
          cv[s].push({ title: cloneLine(oe.title), bullets: bl });
          used.add(cv[s].length - 1);
          continue;
        }
        used.add(best);
        const e = cv[s][best], oy = yearsOf(oe.title.text);
        if (!e.title) e.title = cloneLine(oe.title);
        else if ([...oy].some((y) => !yearsOf(e.title.text).has(y)) && cmp(e.title.text) !== cmp(oe.title.text)) { dropped.push({ text: e.title.text, why: 'header without its years' }); e.title = cloneLine(oe.title); }
      }
    }
  }
  function enforce(cv, origCv, dropped) {
    const cut = (arr, max, why) => { while (arr.length > max) dropped.push({ text: arr.pop().text, why }); };
    restoreStructure(cv, origCv, dropped);
    // the same source line (or the same text) twice in one entry: keep the first
    for (const s of ['projects', 'experience', 'education']) cv[s].forEach((e) => {
      const seen = new Set();
      e.bullets = e.bullets.filter((b) => {
        const keys = [...b.src, 't:' + cmp(b.text)];
        if (keys.some((k) => seen.has(k))) { dropped.push({ text: b.text, why: 'duplicate' }); return false; }
        keys.forEach((k) => seen.add(k)); return true;
      });
    });
    // experience, projects and education newest first (by the latest year in the title; ties, and entries without a year, keep the model's order)
    const newestFirst = (arr) => (arr.some((e) => yearOf(e.title && e.title.text) > 0) ? arr.map((e, i) => ({ e, i, y: yearOf(e.title && e.title.text) })).sort((a, b) => (b.y - a.y) || (a.i - b.i)).map((x) => x.e) : arr);
    cv.experience = newestFirst(cv.experience);
    cv.projects = newestFirst(cv.projects);
    cv.education = newestFirst(cv.education);
    dedupe(cv, dropped);
    cv.experience.forEach((e, i) => cut(e.bullets, i === 0 ? 5 : 3, i === 0 ? 'max 5 bullets in the latest role' : 'max 3 bullets in an older role'));
    cv.projects.forEach((e) => cut(e.bullets, 3, 'max 3 bullets per project'));
    // the summary: 2-3 sentences; if nothing is left, his own summary
    if (!cv.summary.length && origCv && origCv.summary.length) cv.summary = origCv.summary.map((l) => ({ ...l, src: [...l.src] }));
    const sentences = cv.summary.map((l) => l.text).join(' ').split(/(?<=[.!?])\s+/).filter(Boolean);
    if (sentences.length > 3 && cv.summary.length > 1) cut(cv.summary, Math.max(1, cv.summary.length - (sentences.length - 3)), 'summary longer than 3 sentences');
    // the summary: objective facts only (no character traits), and ONE block
    cv.summary = cv.summary.filter((l) => {
      const nt = stripSubjective(l.text);
      if (nt === l.text) return true;
      dropped.push({ text: l.text, why: 'subjective self-description' });
      if (!nt) return false;
      l.text = nt; l.changed = true; return true;
    });
    if (!cv.summary.length && origCv && origCv.summary.length) {
      cv.summary = origCv.summary.map((l) => ({ ...l, src: [...l.src], text: stripSubjective(l.text), changed: stripSubjective(l.text) !== l.text })).filter((l) => l.text);
    }
    if (cv.summary.length > 1) {
      const ls = cv.summary, text = ls.map((l) => l.text.trim()).join(' '), old = ls.map((l) => l.old || '').filter(Boolean).join(' ');
      cv.summary = [{ text, src: [...new Set(ls.flatMap((l) => l.src))], old, changed: ls.some((l) => l.changed) || !old || cmp(text) !== cmp(old) }];
    }
    // ONE summary block: no sentence twice (two lines that went back to the same original paragraph), nothing subjective left
    if (cv.summary.length === 1) {
      const seenS = new Set(), l0 = cv.summary[0];
      const t = stripSubjective(l0.text).split(/(?<=[.!?])\s+/).filter((x) => { const k = cmp(x); if (!k || seenS.has(k)) return false; seenS.add(k); return true; }).join(' ');
      if (t !== l0.text) { l0.text = t; l0.changed = true; }
      if (!t) cv.summary = [];
    }
    if (cv.headline && cv.headline.text.split(/\s+/).length > 10) { dropped.push({ text: cv.headline.text, why: 'a headline is a short title, not a second summary' }); cv.headline = null; }
    // education: short; never contact details or another section
    cv.education.forEach((e) => {
      const bad = (l) => CONTACT_RE.test(l.text) || !!headingOf(l.text);
      if (e.title && bad(e.title)) { dropped.push({ text: e.title.text, why: 'education: not part of the education' }); e.title = null; }
      e.bullets = e.bullets.filter((b) => { if (!bad(b)) return true; dropped.push({ text: b.text, why: 'education: not part of the education' }); return false; });
      cut(e.bullets, 2, 'education: short');
    });
    // skills: at most 5 lines; the surplus is merged into the last one
    if (cv.skills.length > 5) {
      const rest = cv.skills.splice(4), he = HEB.test(rest.map((l) => l.text).join(' '));
      const items = rest.map((l) => l.text.replace(/^[^:]{1,40}:\s*/, '').trim().replace(/[.\s]+$/, '')).filter(Boolean);
      cv.skills.push({ text: (he ? 'נוספים: ' : 'Other: ') + items.join(', '), src: rest.flatMap((l) => l.src), old: rest.map((l) => l.old || l.text).join(' '), changed: true });
    }
    ['projects', 'experience', 'education'].forEach((s) => { cv[s] = cv[s].filter((e) => e.title || e.bullets.length); });
    return cv;
  }
  // a summary states facts (years, domain, target role, results), never character traits
  const SUBJECTIVE = /תשוקה|יכולת\s+למידה|למידה\s+עצמ|יצירתי|מוטיבציה|נלהב|סקרנ|passionate|self-motivated|creativ|hard-?working|quick learner|team player/i;
  function stripSubjective(text) {
    // whole sentences only: a clause cut out of a sentence leaves a fragment
    return String(text).replace(/\s+([.,:;!?])/g, '$1').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s && !SUBJECTIVE.test(s))
      .join(' ').replace(/\s+/g, ' ').replace(/\s+([.,:;!?])/g, '$1').trim();
  }

  // soft skills: short nouns, at most 7, each backed by a source line of the ORIGINAL CV; no evidence or a cliché → dropped
  const SOFT_OK = /חשיבה\s+(?:יצירתית|אנליטית|פיננסית|אסטרטגית|עסקית)|creative\s+thinking/gi;
  function cleanSoft(cv, byId, lang, dropped) {
    const seen = new Set();
    cv.soft = (cv.soft || []).filter((s) => {
      s.text = String(s.text || '').replace(/\s+/g, ' ').replace(/[.,;\s]+$/, '').trim();
      s.src = (s.src || []).filter((id) => byId.has(id));
      const k = s.text.toLowerCase();
      let why = '';
      if (!s.text || seen.has(k)) why = 'duplicate soft skill';
      else if (!s.src.length) why = 'soft skill without a supporting line in the CV';
      else if (s.text.split(/\s+/).length > 4 || /[.!?:;,]/.test(s.text)) why = 'soft skill must be a short noun phrase';
      else if (lint().lintLine(s.text.replace(SOFT_OK, ''), lang).length) why = 'cliché soft skill';
      if (why) { dropped.push({ text: s.text, why }); return false; }
      seen.add(k); return true;
    }).slice(0, 7);
  }

  // one A4 page at 10.5pt: a rough count of printed lines; the print view measures the real height
  const CPL = { en: 100, he: 96 };
  const BUDGET = 56;
  const MAX_WORDS = 450;
  const wordCount = (cv) => walk(cv).reduce((a, it) => a + String(it.line.text).split(/\s+/).filter(Boolean).length, 0);
  function pageUnits(cv, lang) {
    const cpl = CPL[lang] || 100, ln = (s, w = cpl) => Math.max(1, Math.ceil(String(s || '').length / w));
    let u = 2 + 1.3 + (cv.headline ? 1.2 : 0);
    if (cv.summary.length) u += 1.8 + ln(cv.summary.map((l) => l.text).join(' '));
    const soft = (cv.soft || []).length;
    if (cv.skills.length || soft) u += 1.8 + cv.skills.reduce((a, l) => a + ln(l.text), 0) + (soft ? 1 : 0);
    for (const s of ['projects', 'experience', 'education']) {
      if (!cv[s].length) continue;
      u += 1.8;
      cv[s].forEach((e) => { if (e.title) u += ln(e.title.text) + 0.35; e.bullets.forEach((b) => { u += ln(b.text, cpl - 5) + 0.1; }); });
    }
    return u;
  }
  function fitPage(cv, lang, dropped) {
    const steps = [
      () => { for (let i = cv.experience.length - 1; i >= 1; i--) if (cv.experience[i].bullets.length > 2) return cv.experience[i].bullets; },
      () => { for (let i = cv.projects.length - 1; i >= 0; i--) if (cv.projects[i].bullets.length > 1) return cv.projects[i].bullets; },
      () => { for (let i = cv.education.length - 1; i >= 0; i--) if (cv.education[i].bullets.length > 1) return cv.education[i].bullets; },
      () => (cv.experience[0] && cv.experience[0].bullets.length > 3 ? cv.experience[0].bullets : null),
      () => { for (let i = cv.experience.length - 1; i >= 1; i--) if (cv.experience[i].bullets.length > 1) return cv.experience[i].bullets; },
    ];
    let guard = 60;
    while ((pageUnits(cv, lang) > BUDGET || wordCount(cv) > MAX_WORDS) && guard--) {
      let arr = null;
      for (const s of steps) { arr = s(); if (arr) break; }
      if (!arr) {
        if (cv.projects.length > 2) { const e = cv.projects.pop(); dropped.push({ text: (e.title ? e.title.text : '') || (e.bullets[0] || {}).text, why: 'one page' }); continue; }
        break;
      }
      dropped.push({ text: arr.pop().text, why: 'one page' });
    }
    return pageUnits(cv, lang) <= BUDGET && wordCount(cv) <= MAX_WORDS;
  }

  function capChanges(cv, max, rejected) {
    const changed = walk(cv).filter((it) => it.line.changed);
    if (changed.length <= max) return;
    // the summary first, then in reading order
    const keep = new Set([...changed.filter((it) => it.sec === 'summary' || it.sec === 'headline'), ...changed.filter((it) => it.sec !== 'summary' && it.sec !== 'headline')].slice(0, max).map((it) => it.key));
    revert(cv, changed.filter((it) => !keep.has(it.key)).map((it) => it.key), () => ['more than ' + max + ' changed lines'], rejected);
  }

  // ---------- the whole flow (gen is injected: window.SITE.gen in the browser, a fake in tests) ----------
  /**
   * opts: { gen(prompt, {system, json, maxTokens}) → Promise<string>, cvText, lang: 'he'|'en', job: [lines], ask, name, maxChanged }
   * → { cv, lang, changes:[{key, sec, old, text}], rejected:[{key, sec, text, old, why}], dropped:[{text, why}], missing:[], calls, fallback, fits }
   */
  async function tailor(opts) {
    const lang = opts.lang === 'he' ? 'he' : 'en';
    const cvText = normalizeHe(opts.cvText);   // the PDF damage is repaired here, in code; the stored CV is not touched
    const { system, prompt, lines } = buildPrompt({ cvText, lang, job: opts.job, ask: opts.ask, name: opts.name || '' });
    const byId = new Map(lines.map((l) => [l.id, l.text]));
    const ctx = { origNorm: cmp(lines.map((l) => l.text).join(' ')), idx: factIndex(cvText), byId, lang, terms: termsOf(cvText, lang) };
    const origCv = parseOriginal(cvText);
    const rejected = [], dropped = [];
    let calls = 0, retried = false, cv = null;
    const ask = async (p, s) => { calls++; return opts.gen(p, { system: s, json: true, maxTokens: 8192 }); };

    try { cv = fromModel(parseJSON(await ask(prompt, system))); } catch (e) { cv = null; }
    if (!cv) {
      // the one retry goes to a broken answer
      retried = true;
      try { cv = fromModel(parseJSON(await ask(prompt + '\n\nYour last answer was not valid JSON in the asked shape. Return only the JSON object.', system))); } catch (e) { cv = null; }
    }
    let fallback = false;
    if (!cv) { cv = origCv; fallback = true; }

    let problems = check(cv, ctx);
    if (problems.length && !retried && !fallback) {
      retried = true;
      try {
        const fp = buildFixPrompt(problems, cvText);
        const j = parseJSON(await ask(fp.prompt, fp.system));
        applyFixes(cv, j && j.fixes);
      } catch (e) { /* keep the lines as they are; they are reverted below */ }
      problems = check(cv, ctx);
    }
    if (problems.length) {
      const why = new Map(problems.map((p) => [p.key, p.msgs]));
      revert(cv, problems.map((p) => p.key), (k) => why.get(k) || [], rejected);
      check(cv, ctx);   // the reverted lines are his own again
    }
    capChanges(cv, opts.maxChanged || MAX_CHANGED, rejected);
    enforce(cv, origCv, dropped);
    cleanSoft(cv, byId, lang, dropped);
    const fits = fitPage(cv, lang, dropped);
    const changes = walk(cv).filter((it) => it.line.changed).map((it) => ({ key: it.key, sec: it.sec, old: it.line.old, text: it.line.text }));
    return { cv, lang, changes, rejected, dropped, missing: cv.missing || [], calls, fallback, fits, origFlags: flagOriginal(origCv, lang) };
  }

  // the owner's own lines that the linter would flag: shown as a hint, never changed by the code
  function flagOriginal(origCv, lang) {
    return walk(origCv).map((it) => ({ text: it.line.text, f: lint().lintLine(it.line.text, lang).filter((f) => f.code === 'banned') })).filter((x) => x.f.length).slice(0, 6)
      .map((x) => ({ text: x.text, msgs: x.f.map((f) => f.msg) }));
  }

  /** Undo one change (the review's checkbox): the line goes back to his original text. */
  function undoChange(cv, key) {
    const it = walk(cv).find((x) => x.key === key);
    if (!it || !it.line.changed) return false;
    if (it.line.old) { it.line.undone = it.line.text; it.line.text = it.line.old; it.line.changed = false; return true; }
    return false;
  }
  function redoChange(cv, key) {
    const it = walk(cv).find((x) => x.key === key);
    if (!it || !it.line.undone) return false;
    it.line.text = it.line.undone; delete it.line.undone; it.line.changed = true; return true;
  }

  // ---------- contact line ----------
  const bare = (u) => String(u || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '');
  /** phone, email, LinkedIn, GitHub, site: from the CV text first, then from the owner's settings. Never an address, ID, age or marital status. */
  function contactLine(cvText, me) {
    const t = String(cvText || ''), m = me || {};
    const phone = (t.match(/(?:\+972[-\s]?|0)5\d[-\s]?\d{3}[-\s]?\d{4}/) || [])[0] || m.phone || '';
    const email = m.email || (t.match(/[\w.+-]+@[\w-]+\.[\w.-]+/) || [])[0] || '';
    const linkedin = (t.match(/(?:https?:\/\/)?(?:[\w-]+\.)?linkedin\.com\/in\/[\w%-]+/i) || [])[0] || m.linkedin || '';
    const github = (t.match(/(?:https?:\/\/)?github\.com\/[\w-]+/i) || [])[0] || m.github || '';
    const site = m.site || '';
    return [phone, email, linkedin, github, site].map(bare).filter(Boolean);
  }

  // ---------- the document, as blocks (the same for Word and PDF) ----------
  function blocks(cv, o) {
    const lang = o.lang === 'he' ? 'he' : 'en', H = HEADINGS[lang];
    const out = [{ type: 'name', text: o.name }];
    // the document never carries the title "קורות חיים" / "CV" (the name is the title)
    if (cv.headline && cv.headline.text && !/^\s*(קורות חיים|curriculum vitae|resume|résumé|cv)\s*$/i.test(cv.headline.text)) out.push({ type: 'headline', text: cv.headline.text });
    out.push({ type: 'contact', text: (o.contact || []).join(' | '), parts: o.contact || [] });
    for (const s of ORDER) {
      if (s === 'summary') {
        // one block, no sentence twice and no subjective sentence, even after "undo" put the original paragraph back
        const seenS = new Set();
        const text = stripSubjective(cv.summary.map((l) => l.text).join(' ')).split(/(?<=[.!?])\s+/).filter((x) => { const k = cmp(x); if (!k || seenS.has(k)) return false; seenS.add(k); return true; }).join(' ');
        if (text) out.push({ type: 'h', text: H.summary }, { type: 'p', text });
        continue;
      }
      if (s === 'skills') {
        const soft = (cv.soft || []).map((x) => x.text).filter(Boolean);
        if (!cv.skills.length && !soft.length) continue;
        out.push({ type: 'h', text: H.skills });
        cv.skills.forEach((l) => { const m = l.text.match(/^([^:]{2,40}):\s*(.+)$/); out.push(m ? { type: 'skill', label: m[1].trim(), text: m[2].trim() } : { type: 'p', text: l.text }); });
        if (soft.length) out.push({ type: 'skill', label: lang === 'he' ? 'כישורים' : 'Skills', soft: true, text: soft.slice(0, 7).join(', ') });   // label "כישורים" ({{FIRST_NAME_EN}}, 15.11)
        continue;
      }
      if (!cv[s].length) continue;
      out.push({ type: 'h', text: H[s] });
      cv[s].forEach((e) => { if (e.title) out.push({ type: 'entry', text: e.title.text }); e.bullets.forEach((b) => out.push({ type: 'bullet', text: b.text })); });
    }
    return out;
  }

  // ---------- file names ----------
  /** "<full name> - קורות חיים.docx" (Hebrew) or "<Full Name> - CV.docx" (English); no company in the name. */
  function fileName(fullName, lang, ext) {
    const who = String(fullName || '').normalize('NFKC').replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();
    return `${who ? who + ' - ' : ''}${lang === 'he' ? 'קורות חיים' : 'CV'}.${ext}`;
  }

  // ---------- DOCX: hand-built WordprocessingML in a STORE zip ----------
  const xmlEsc = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  // in a Hebrew paragraph, Latin words run left-to-right and everything else is marked right-to-left
  // A Latin / number run is one unit with its brackets: "Python (PyCharm)", "SQL (DB Browser)", "Customer Segmentation", "3NF", "+400".
  // In a Hebrew line it is wrapped in an isolate (LRI…PDI in Word, <bdi dir="ltr"> in the print view), so it never reorders with the Hebrew around it.
  const LW = "[A-Za-z0-9@](?:[A-Za-z0-9+#.&/'@_-]*[A-Za-z0-9+#])?";
  const LITEM = `(?:\\+?${LW}(?:[ ,]+\\+?${LW})*|\\([ ]?${LW}(?:[ ,]+${LW})*[ ]?\\))`;
  const LATIN = new RegExp(`${LITEM}(?:[ ,]+${LITEM})*`, 'g');
  const LRI = '⁦', PDI = '⁩';
  // a year range "2021 – 2025" stays in the Hebrew (RTL) run, so a Hebrew reader meets 2021 first, like
  // "2016 – 2020: …" in education; only Latin words (and "+400"-like numbers) are isolated
  const isoRun = (s) => /[A-Za-z]/.test(s) || /^\+\d/.test(s);
  // "(Bluegate Logistics), 2021 – 2025": the trailing year belongs to the range, not to the Latin run
  const trimYear = (s, after) => (/^\s*[–-]/.test(after) ? s.replace(/[ ,]+(?:19|20)\d{2}$/, '') : s);
  function runs(text, rtl, bold) {
    const r = (t, isRtl) => t ? `<w:r><w:rPr>${bold ? '<w:b/><w:bCs/>' : ''}${isRtl ? '<w:rtl/>' : ''}</w:rPr><w:t xml:space="preserve">${xmlEsc(t)}</w:t></w:r>` : '';
    const t = String(text || '');
    if (!rtl) return r(t, false);
    let out = '', last = 0;
    for (const m of t.matchAll(LATIN)) {
      const w = trimYear(m[0], t.slice(m.index + m[0].length));
      if (!isoRun(w)) continue;
      out += r(t.slice(last, m.index), true) + r(LRI + w + PDI, false); last = m.index + w.length;
    }
    return out + r(t.slice(last), true);
  }
  /** The same isolation for the print view. */
  function bidiHtml(text, rtl) {
    const t = String(text == null ? '' : text);
    if (!rtl) return htmlEsc(t);
    let out = '', last = 0;
    for (const m of t.matchAll(LATIN)) {
      const w = trimYear(m[0], t.slice(m.index + m[0].length));
      if (!isoRun(w)) continue;
      out += htmlEsc(t.slice(last, m.index)) + `<bdi dir="ltr">${htmlEsc(w)}</bdi>`; last = m.index + w.length;
    }
    return out + htmlEsc(t.slice(last));
  }
  function docxParts(bl, o) {
    const rtl = o.lang === 'he';
    // Hebrew: every paragraph is <w:bidi/> and has no w:jc, so it starts at the right edge (in a bidi paragraph the default alignment is "start");
    // a bullet carries its own hanging indent so wrapped lines line up with the text, not the bullet (order of the children follows the schema)
    const P = (style, inner, extra = '', after = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}${rtl ? '<w:bidi/>' : ''}${after}</w:pPr>${inner}</w:p>`;
    const body = bl.map((b) => {
      if (b.type === 'name') return P('Title', runs(b.text, rtl));
      if (b.type === 'headline') return P('Subtitle', runs(b.text, rtl));
      if (b.type === 'contact') return P('Contact', runs(b.text, rtl));
      if (b.type === 'h') return P('Heading1', runs(b.text, rtl));
      if (b.type === 'entry') return P('Heading2', runs(b.text, rtl));
      if (b.type === 'bullet') return P('ListBullet', runs(b.text, rtl), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>', '<w:ind w:left="340" w:hanging="227"/>');
      if (b.type === 'skill') return P(null, (b.label ? runs(b.label + ': ', rtl, true) : '') + runs(b.text, rtl));
      return P(null, runs(b.text, rtl));
    }).join('');
    const sect = `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="794" w:right="964" w:bottom="794" w:left="964" w:header="0" w:footer="0" w:gutter="0"/>${rtl ? '<w:bidi/>' : ''}</w:sectPr>`;
    const document = `${XML}<w:document ${W}><w:body>${body}${sect}</w:body></w:document>`;
    const rp = (sz, b) => `<w:rPr>${b ? '<w:b/><w:bCs/>' : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
    const style = (id, name, ppr, rpr, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>${extra}<w:qFormat/>${ppr}${rpr}</w:style>`;
    const styles = `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="${rtl ? 'he-IL' : 'en-US'}" w:eastAsia="en-US" w:bidi="he-IL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="30" w:line="247" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
      style('Title', 'Title', '<w:pPr><w:spacing w:after="20"/></w:pPr>', rp(24, true)) +
      style('Subtitle', 'Subtitle', '<w:pPr><w:spacing w:after="20"/></w:pPr>', rp(21, false)) +
      style('Contact', 'Contact', '<w:pPr><w:spacing w:after="60"/></w:pPr>', rp(20, false)) +
      style('Heading1', 'heading 1', '<w:pPr><w:keepNext/><w:spacing w:before="150" w:after="40"/><w:outlineLvl w:val="0"/></w:pPr>', rp(22, true)) +
      style('Heading2', 'heading 2', '<w:pPr><w:keepNext/><w:spacing w:before="70" w:after="20"/><w:outlineLvl w:val="1"/></w:pPr>', rp(21, true)) +
      style('ListBullet', 'List Bullet', '<w:pPr><w:numPr><w:numId w:val="1"/></w:numPr><w:spacing w:after="20"/><w:ind w:left="340" w:hanging="227"/></w:pPr>', '') +
      '</w:styles>';
    const numbering = `${XML}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="340" w:hanging="227"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/></w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
    const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    return [
      ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
      ['_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
      ['docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEsc(o.title || '')}</dc:title><dc:creator>${xmlEsc(o.name || '')}</dc:creator><dc:language>${rtl ? 'he-IL' : 'en-US'}</dc:language></cp:coreProperties>`],
      ['word/_rels/document.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/></Relationships>`],
      ['word/document.xml', document],
      ['word/styles.xml', styles],
      ['word/numbering.xml', numbering],
    ];
  }

  // zip with no compression (STORE) + CRC-32
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  const utf8 = (s) => new TextEncoder().encode(s);
  function zipStore(files, date) {
    const d = date || new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const chunks = [], central = [];
    let offset = 0;
    for (const [name, content] of files) {
      const nb = utf8(name), data = typeof content === 'string' ? utf8(content) : content, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true); h.setUint16(28, 0, true);
      chunks.push(new Uint8Array(h.buffer), nb, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, nb.length, true); c.setUint16(30, 0, true); c.setUint16(32, 0, true); c.setUint16(34, 0, true); c.setUint16(36, 0, true); c.setUint32(38, 0, true); c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), nb);
      offset += 30 + nb.length + data.length;
    }
    const cdSize = central.reduce((a, b) => a + b.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
    const all = [...chunks, ...central, new Uint8Array(e.buffer)];
    const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
    let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
    return out;
  }
  const toDocx = (bl, o) => zipStore(docxParts(bl, o));

  // ---------- PDF: a print view (the browser writes a text PDF with "Save as PDF") ----------
  const htmlEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function printHtml(bl, o) {
    const rtl = o.lang === 'he', size = o.fontPt || 10.5, pad = o.padMm || [13, 16];
    const link = (p) => { const href = /@/.test(p) ? 'mailto:' + p : /^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(p) ? 'https://' + p : ''; return href ? `<a href="${htmlEsc(href)}" dir="ltr">${htmlEsc(p)}</a>` : `<span dir="ltr">${htmlEsc(p)}</span>`; };
    let body = '', inList = false;
    // every block carries the page direction and starts at the start edge (right in Hebrew); Latin / number runs are isolated
    const D = ` dir="${rtl ? 'rtl' : 'ltr'}"`, T = (s) => bidiHtml(s, rtl);
    for (const b of bl) {
      if (b.type !== 'bullet' && inList) { body += '</ul>'; inList = false; }
      if (b.type === 'name') body += `<h1${D}>${T(b.text)}</h1>`;
      else if (b.type === 'headline') body += `<p class="headline"${D}>${T(b.text)}</p>`;
      else if (b.type === 'contact') body += `<p class="contact"${D}>${(b.parts || []).map(link).join(' | ')}</p>`;
      else if (b.type === 'h') body += `<h2${D}>${T(b.text)}</h2>`;
      else if (b.type === 'entry') body += `<p class="entry"${D}>${T(b.text)}</p>`;
      else if (b.type === 'bullet') { if (!inList) { body += `<ul${D}>`; inList = true; } body += `<li${D}>${T(b.text)}</li>`; }
      else if (b.type === 'skill') body += `<p class="skill"${D}>${b.label ? `<b>${T(b.label)}:</b> ` : ''}${T(b.text)}</p>`;
      else body += `<p${D}>${T(b.text)}</p>`;
    }
    if (inList) body += '</ul>';
    const css = `@page { size: A4; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { font-family: Arial, "Liberation Sans", Helvetica, sans-serif; font-size: ${size}pt; line-height: 1.25; -webkit-print-color-adjust: economy; }
.page { box-sizing: border-box; width: 210mm; padding: ${pad[0]}mm ${pad[1]}mm; -webkit-box-decoration-break: clone; box-decoration-break: clone; text-align: ${rtl ? 'right' : 'left'}; }
h1, h2, p, ul, li { text-align: ${rtl ? 'right' : 'left'}; }
h1 { font-size: 12pt; font-weight: bold; margin: 0 0 0.6mm; }
h2 { font-size: 11pt; font-weight: bold; margin: 3mm 0 0.8mm; break-after: avoid; page-break-after: avoid; }
p { margin: 0 0 0.6mm; }
.headline { margin-bottom: 0.4mm; }
.contact { margin-bottom: 1mm; }
.entry { font-weight: bold; margin-top: 1.4mm; break-after: avoid; page-break-after: avoid; }
ul { margin: 0 0 0.6mm; padding: 0; padding-inline-start: 4.5mm; list-style-position: outside; }
bdi { unicode-bidi: isolate; }
li { margin: 0 0 0.35mm; }
a { color: inherit; text-decoration: none; }`;
    return `<!doctype html><html lang="${rtl ? 'he' : 'en'}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${htmlEsc(o.title || '')}</title><style>${css}</style></head><body><main class="page">${body}</main></body></html>`;
  }

  root.CVFile = {
    MAX_CHANGED, ORDER, HEADINGS, norm, normalizeHe, stripSubjective, numberLines, parseOriginal, buildPrompt, buildFixPrompt, parseJSON, fromModel, walk, factIndex, newFacts, novelty,
    check, enforce, dedupe, fitPage, wordCount, pageUnits, capChanges, tailor, undoChange, redoChange, contactLine, blocks, fileName, docxParts, zipStore, crc32, toDocx,
    printHtml, isHebrewText, bidiHtml, cleanSoft, restoreStructure, termsOf, recase,
  };
})(typeof window !== 'undefined' ? window : globalThis);
