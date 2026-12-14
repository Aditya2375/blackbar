import { chromium } from '/tmp/pw/node_modules/playwright-core/index.mjs';

const URL = process.env.BB_URL || 'http://127.0.0.1:8123/index.html';
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none']
});
const page = await browser.newPage({ viewport: { width: 1600, height: 950 }, deviceScaleFactor: 1 });
page.on('console', m => console.log('CONSOLE', m.type(), m.text()));
page.on('pageerror', e => console.log('PAGEERROR', e.message));
page.on('requestfailed', r => console.log('REQFAIL', r.url(), r.failure()?.errorText));

await page.goto(URL, { waitUntil: 'networkidle' });
await page.screenshot({ path: 'shots/00-empty.png' });

await page.click('#btnSample');
await page.waitForFunction(() => document.querySelectorAll('.finding').length > 0, null, { timeout: 45000 });
await page.waitForTimeout(700);
await page.screenshot({ path: 'shots/01-audit.png' });

const audit = await page.evaluate(() => {
  const s = window.BB_APP.state.audit;
  return {
    score: s.score, label: s.scoreLabel, totalChars: s.totalChars,
    findings: s.findings.map(f => ({ id: f.id, kind: f.kind, type: f.type, page: f.page, value: f.value, hidden: !!f.hidden, faint: !!f.faint, contrast: f.contrast, box: f.box && {x:+f.box.x.toFixed(1),y:+f.box.y.toFixed(1),w:+f.box.w.toFixed(1),h:+f.box.h.toFixed(1)}, enabled: f.enabled })),
    meta: s.metaFields, attachments: s.attachments, annots: s.annotCount, fields: s.fieldCount, js: s.jsCount
  };
});
console.log('AUDIT ' + JSON.stringify(audit, null, 1));

// page 2 to look at the hidden line
await page.click('#btnNext');
await page.waitForTimeout(900);
await page.screenshot({ path: 'shots/02-page2.png' });

await page.click('#btnRedact');
await page.waitForSelector('#cardVerify:not([hidden])', { timeout: 90000 });
await page.waitForTimeout(600);
await page.screenshot({ path: 'shots/03-verify.png' });

const verify = await page.evaluate(() => ({
  ok: window.BB_APP.state.verify.ok,
  checks: window.BB_APP.state.verify.checks,
  stats: window.BB_APP.state.verify.stats,
  bytes: window.BB_APP.state.outputBytes.length
}));
console.log('VERIFY ' + JSON.stringify(verify, null, 1));

// save the produced pdf for an outside check
const b64 = await page.evaluate(() => {
  let s = '';
  const b = window.BB_APP.state.outputBytes;
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
});
const fs = await import('node:fs');
fs.writeFileSync('shots/output-redacted.pdf', Buffer.from(b64, 'base64'));
console.log('wrote shots/output-redacted.pdf');

await browser.close();
