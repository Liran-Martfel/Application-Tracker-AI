// 27.11.2026 fixes: bounces / auto-replies ignored, quoted text not read as the company's words, roles and companies cleaned,
// the archive is not "progress". node apps-script/test/fixes.test.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = path.join(__dirname, '..');
const code = fs.readdirSync(dir).filter((f) => f.endsWith('.gs')).sort().map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
const ctx = vm.createContext({ console: { log() {}, warn() {} }, Utilities: { formatDate: () => '2026-11-27' }, PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) }, ContentService: {}, LockService: {}, GmailApp: {}, Session: {}, SpreadsheetApp: {}, ScriptApp: { getProjectTriggers: () => [] } });
vm.runInContext(code, ctx);
const f = (n) => vm.runInContext(n, ctx);
let pass = 0, fail = 0;
const ok = (name, cond, info) => { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, JSON.stringify(info)); } };
const sys = f('systemMail_');
ok('bounce (Delay) is system mail', sys({ subject: 'Delivery Status Notification (Delay)', from_domain: 'googlemail.com' }));
ok('bounce (Failure) is system mail', sys({ subject: 'Delivery Status Notification (Failure)', from_domain: 'x.com' }));
ok('out of office is system mail', sys({ subject: 'Automatic reply: קורות חיים', from_domain: 'initech.co.il' }));
ok('Hebrew auto-reply is system mail', sys({ subject: 'מענה אוטומטי: הגשת מועמדות', from_domain: 'x.co.il' }));
ok('a real reply is not system mail', !sys({ subject: 'Re: AI Engineer - interview', from_domain: 'globex-ins.co.il' }));
const cr = f('classifyReply_');
ok('quoted CV request in my own mail is not "details requested"', cr('Re: מועמדות', 'Thanks, received.\n\nOn Mon, Nov 5, 2026 Dana wrote:\n> please find my CV and projects attached') === '', cr('Re: מועמדות', 'Thanks, received.\n\nOn Mon, Nov 5, 2026 Dana wrote:\n> please find my CV and projects attached'));
ok('a real question still is', cr('Re: מועמדות', 'Could you send your portfolio?') === 'בקשת פרטים');
const role = f('cleanRole_');
const cases = { 'applying for a': '', 'your application for the': '', 'taking the time to apply for the following': '', 'מפתח/ת בינה מלאכותית התקבלה בהצלחה': '', 'mation Associate | Globex Legal - הגשת מועמדות, דנה כהן': '',
  'your interest in the AI SW Infrastructure Engineer': 'AI SW Infrastructure Engineer', 'applying Automation Engineer - Student': 'Automation Engineer - Student', 'Junior Software Developer': 'Junior Software Developer', 'AI Engineer': 'AI Engineer', 'דאטה אנליסט': 'דאטה אנליסט' };
Object.entries(cases).forEach(([i, want]) => ok('role: ' + i + ' → ' + (want || '(none)'), role(i) === want, role(i)));
const own = f('roleFromOwnSubject_');
ok('own subject: "Transformation" is not "for"', own('AI & Digital Transformation Associate | Globex Legal - הגשת מועמדות') !== 'mation Associate | Globex Legal - הגשת מועמדות', own('AI & Digital Transformation Associate | Globex Legal - הגשת מועמדות'));
const co = f('cleanCompany_');
ok('company: indeed → לא צוין (indeed)', co('indeed') === 'לא צוין (indeed)');
ok('company: Umbrella stays', co('Umbrella') === 'Umbrella');
const life = fs.readFileSync(path.join(dir, 'Lifecycle.gs'), 'utf8');
ok('archive event kind is ארכיון, not התקדמות', /note\(app, 'ארכיון', 'הועבר לארכיון/.test(life) && !/note\(app, 'התקדמות', '(?:הועבר|חזר)/.test(life));

// 4.12.2026
const rib = f('REJECT_IN_BODY'), ar = f('APPLIED_RE'), cb = f('companyFromBody_'), dc = f('domainCompany_'), bd = f('baseDomain_');
ok('A rejection inside a "הגשת מועמדות" mail is a rejection', rib.test('היי דנה, תודה שהגשת מועמדות למשרה AI PRODUCT לצערנו אין התאמה בין קורות החיים'));
ok('a plain confirmation is not a rejection', !rib.test('תודה על הגשת מועמדותך, קורות החיים התקבלו במערכת ונבדקים'));
ok('Initech "first step … by applying" is a confirmation', ar.test('Your Initech Journey Begins Here – Next Steps for Your Application\nThank you for taking the first step towards a career at Initech by applying!'));
ok('ATS body names the company', cb('שלום דנה אנו מודים לך על הגשת מועמדותך לתפקיד באקמה תעשיות. קורות החיים שלך התקבלו') === 'אקמה תעשיות', cb('שלום דנה אנו מודים לך על הגשת מועמדותך לתפקיד באקמה תעשיות. קורות החיים שלך התקבלו'));
ok('ATS body names the company of the HR team', cb('תודה רבה על שיתוף הפעולה, צוות משאבי אנוש -Globex') === 'Globex', cb('תודה רבה על שיתוף הפעולה, צוות משאבי אנוש -Globex'));
ok('jobalerts.initech.com → Initech', dc('jobalerts.initech.com') === 'Initech');
ok('base domain: jobalerts.globex.com → globex.com', bd('jobalerts.globex.com') === 'globex.com');
ok('base domain: hr@globex-ins.co.il → globex-ins.co.il', bd('globex-ins.co.il') === 'globex-ins.co.il');
ok('role: "Aman\'s Application Hi, Thank you for applying f" → none', role("applying for Acme's Application Hi, Thank you for applying f") === '' , role("applying for Acme's Application Hi, Thank you for applying f"));
ok('subject words include assessment', /assessment/.test(String(f('SUBJECT_WORDS'))));
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
