// Headless-Test: node src/test.js [ausgabeordner-für-screenshots]
// Ohne Internet: MATHJAX_JS=/pfad/zu/mathjax/es5/tex-svg.js setzen, dann wird die CDN-Adresse dorthin umgeleitet.
const { chromium } = require('playwright');
const path = require('path');
const http = require('http');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || path.join(ROOT, 'docs', 'screenshots');
const ok = (c, msg) => { if (!c) { console.log('FAIL', msg); process.exitCode = 1; } else console.log('ok  ', msg); };
/* Die App wird über einen lokalen Webserver geladen statt über file://: Chromium hält localStorage bei
   file:// nicht zuverlässig (gelegentlich leer nach Neuladen), echte Nutzer verwenden https. */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
function serve(dir) {
  return new Promise(res => {
    const srv = http.createServer((req, rsp) => {
      const f = path.join(dir, decodeURIComponent(req.url.split('?')[0].split('#')[0]).replace(/^\/+/, '') || 'index.html');
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); rsp.end(); return; }
      rsp.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(rsp);
    });
    srv.listen(0, '127.0.0.1', () => res(srv));
  });
}
(async () => {
  const srv = await serve(path.join(ROOT, 'dist')), BASE = `http://127.0.0.1:${srv.address().port}/`;
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage();
  // Termin im eigenen Kalender wählen: Knopf öffnen, zum Monat springen, Tag anklicken
  const pickDp = async (sel, d) => { await p.click(sel); await p.waitForTimeout(80); await p.evaluate(d => { const M = window.__mp; M.UI.dp.month = d.slice(0, 7); M.dpMove(0); }, d); await p.click(`#dpop [data-d="${d}"]`); await p.waitForTimeout(250); };
  if (process.env.MATHJAX_JS) await ctx.route(/cdnjs\.cloudflare\.com\/ajax\/libs\/mathjax\/.*tex-svg/, r => r.fulfill({ path: process.env.MATHJAX_JS, contentType: 'text/javascript' }));
  // Stundenplan: ersten Unterrichtstag eines Zeitraums auf „–“ setzen
  const ttDel = async (vid, gi) => { const d0 = await p.evaluate(([v, gi]) => window.__mp.S.cls.kl8.groups[gi].tt.find(x => x.id === v).lessons.slice().sort((a, b) => a.day - b.day || a.period - b.period)[0].day, [vid, gi]);
    await p.click(`[data-act="ttlen"][data-v="${vid}"][data-d="${d0}"][data-j="0"][data-n="0"]`); };
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  // neuer Browser-Kontext = leerer Speicher; ein Neuladen später prüft, ob alles erhalten bleibt
  await p.goto(BASE + 'index.html#heute'); await p.waitForTimeout(500);
  // Die Liste klappt Erledigtes ein, „Planung anpassen“ ist zu; die Tests sprechen Zeilen über ihren Index an und öffnen beides
  await p.evaluate(() => { window.__mp.UI.date = '2026-11-17'; window.__mp.UI.listAll = true; window.__mp.UI.planAdj = true; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  await p.waitForTimeout(200);

  // Einrichtungsassistent: öffnet beim ersten Start, fragt Klassen und Unterrichtszeiten ab
  ok(!(await p.$eval('#overlay', e => e.hidden)) && (await p.innerText('#overlay')).includes('Willkommen'), 'Assistent öffnet beim ersten Start');
  await p.click('#overlay [data-act="obstep"][data-v="1"]'); await p.waitForTimeout(100);
  const obNone = [(await p.$$('#overlay [data-act="mine"]')).length, (await p.$$('#overlay [data-act="mine"]:checked')).length, await p.$eval('#overlay [data-act="obstep"][data-v="2"]', b => b.disabled)];
  await p.check('#overlay [data-act="mine"][data-k="kl6"]'); await p.waitForTimeout(80);
  await p.check('#overlay [data-act="mine"][data-k="kl8"]'); await p.waitForTimeout(80);
  const obPick = [(await p.$$('#overlay [data-act="mine"]:checked')).length, await p.evaluate(() => JSON.stringify(window.__mp.cal().classes))];
  ok(obNone[0] === 19 && obNone[1] === 0 && obNone[2] === true && obPick[0] === 2 && obPick[1] === '["kl6","kl8"]', 'Schritt Klassen: 19 Klassen, keine vorausgewählt, Weiter erst nach Auswahl ' + JSON.stringify([obNone, obPick]));
  await p.screenshot({ path: path.join(OUT, 's_assistent_klassen.png') });
  // Schritt Planung: Standard „nacheinander“; in Strängen lassen sich Lernbereiche A/B zuordnen, der Stundenplan bietet dann B an
  await p.click('#overlay [data-act="obstep"][data-v="2"]'); await p.waitForTimeout(100);
  const obPL0 = await p.evaluate(() => [...document.querySelectorAll('#overlay .obplan')].map(c => (c.querySelector('[data-act="obmode"][aria-selected="true"]') || {}).dataset.v));
  const kl8Keep = await p.evaluate(() => JSON.stringify(window.__mp.S.cls.kl8.seq));
  await p.click('#overlay [data-act="obmode"][data-k="kl8"][data-v="Stränge"]'); await p.waitForTimeout(100);
  const obPL1 = await p.evaluate(() => ({ mode: window.__mp.S.cls.kl8.mode, sel: [...document.querySelectorAll('#overlay [data-act="oblb"][data-k="kl8"]')].map(x => x.value).join('') }));
  await p.selectOption('#overlay [data-act="oblb"][data-k="kl8"][data-lb="LB2"]', 'A'); await p.waitForTimeout(100);
  const obPL2 = await p.evaluate(() => window.__mp.S.cls.kl8.seq.filter(r => /^Z\d/.test(r.code)).every(r => r.strand === 'A'));
  const ttKeepOb = await p.evaluate(() => JSON.stringify({ kl6: window.__mp.S.cls.kl6.groups[0].tt, kl8: window.__mp.S.cls.kl8.groups[0].tt }));
  await p.click('#overlay [data-act="obstep"][data-v="3"]'); await p.waitForTimeout(100);
  // Unterrichtszeiten: Raster zuerst leer, Weiter erst mit mindestens einer Stunde je Klasse
  const obE0 = await p.evaluate(() => ({ on: document.querySelectorAll('#overlay [data-act="ttlen"][aria-pressed="true"]:not([data-n="0"])').length, dis: document.querySelector('#overlay [data-act="obstep"][data-v="4"]').disabled, need: (document.querySelector('#overlay .obneed') || {}).textContent || '', tt: window.__mp.S.cls.kl8.groups[0].tt.length }));
  await p.click('#overlay [data-act="ttlen"][data-g="kl6.a"][data-d="1"][data-j="0"][data-n="1"]'); await p.waitForTimeout(80);
  const obE1 = await p.evaluate(() => document.querySelector('#overlay [data-act="obstep"][data-v="4"]').disabled);
  await p.click('#overlay [data-act="ttlen"][data-g="kl8.a"][data-d="1"][data-j="0"][data-n="1"]'); await p.waitForTimeout(80);
  const obE2 = await p.evaluate(() => document.querySelector('#overlay [data-act="obstep"][data-v="4"]').disabled);
  ok(obE0.on === 0 && obE0.dis && /Klasse 6/.test(obE0.need) && /Klasse 8/.test(obE0.need) && obE0.tt === 1 && obE1 && !obE2,
    'Unterrichtszeiten: alle Tage leer, Weiter erst wenn jede Klasse mindestens eine Stunde hat ' + JSON.stringify([obE0, obE1, obE2]));
  // für die folgenden Tests die Stundenpläne der Vorlage zurückholen (Merker obTT bleibt, das Raster wird nicht erneut geleert)
  await p.evaluate(j => { const t = JSON.parse(j), M = window.__mp; M.S.cls.kl6.groups[0].tt = t.kl6; M.S.cls.kl8.groups[0].tt = t.kl8; M.touch(); }, ttKeepOb);
  await p.click('#overlay [data-act="obstep"][data-v="2"]'); await p.waitForTimeout(80);
  await p.click('#overlay [data-act="obstep"][data-v="3"]'); await p.waitForTimeout(100);
  const obPL3 = await p.evaluate(() => [...document.querySelectorAll('#overlay .obgrid')].map(g => g.querySelector('p.small').textContent));
  await p.click('#overlay [data-act="obstep"][data-v="2"]'); await p.waitForTimeout(100);
  await p.click('#overlay [data-act="obmode"][data-k="kl8"][data-v="nacheinander"]'); await p.waitForTimeout(80);
  await p.click('#overlay [data-act="obmode"][data-k="kl6"][data-v="Stränge"]'); await p.waitForTimeout(80);
  const obPL4 = await p.evaluate(() => { const M = window.__mp; return { kl6: M.S.cls.kl6.mode, kl8: M.S.cls.kl8.mode, lbs6: [...document.querySelectorAll('#overlay [data-act="oblb"][data-k="kl6"]')].length }; });
  await p.evaluate(k => { window.__mp.S.cls.kl8.seq = JSON.parse(k); window.__mp.touch(); }, kl8Keep);
  ok(obPL0.length === 2 && obPL0.every(v => v === 'nacheinander') && obPL1.mode === 'Stränge' && obPL1.sel.length > 3 && /A/.test(obPL1.sel) && /B/.test(obPL1.sel) && obPL2 && !/B/.test(obPL3[0].split('.')[0]) && /Strang A, Strang B, FIL/.test(obPL3[1]) && obPL4.kl6 === 'Stränge' && obPL4.kl8 === 'nacheinander' && obPL4.lbs6 > 1,
    'Schritt Planung: nacheinander vorausgewählt, Lernbereiche einem Strang zuordnen, Stundenplan bietet B nur in Strängen ' + JSON.stringify([obPL0, obPL1, obPL2, obPL3, obPL4]));
  await p.click('#overlay [data-act="obstep"][data-v="3"]'); await p.waitForTimeout(100);
  ok((await p.$$('#overlay .obgrid')).length === 2 && (await p.$$('#overlay .obgrid .ttdays tr')).length === 10 && !(await p.$('#overlay [data-p]')), 'Schritt Unterrichtszeiten: je Klasse die Tage Mo–Fr, ohne Lage im Stundenplan');
  const ttBefore = await p.evaluate(() => window.__mp.S.cls.kl6.groups[0].tt[0].lessons.length);
  await p.click('#overlay [data-act="ttlen"][data-g="kl6.a"][data-d="2"][data-j="0"][data-n="1"]'); await p.waitForTimeout(80);
  const ttMid = await p.evaluate(() => window.__mp.S.cls.kl6.groups[0].tt[0].lessons.length);
  ok(ttMid === ttBefore + 1, 'Klick auf „1 Std.“ legt am Dienstag eine Stunde an');
  await p.screenshot({ path: path.join(OUT, 's_assistent_zeiten.png') });
  // Handy: Klick in eine untere Stunde des Rasters lässt die Scrollposition stehen
  const vpKeep = p.viewportSize();
  await p.setViewportSize({ width: 430, height: 800 }); await p.waitForTimeout(150);
  const obSc = await p.evaluate(() => { const el = document.getElementById('overlay'), c = [el, el.querySelector('.ov-card'), el.querySelector('.obbody')].find(n => n && n.scrollHeight > n.clientHeight + 50);
    if (!c) return null; c.scrollTop = c.scrollHeight; return { sel: c === el ? '' : c.classList.contains('obbody') ? '.obbody' : '.ov-card', top: c.scrollTop }; });
  await p.click('#overlay [data-act="ttlen"][data-g="kl8.a"][data-d="5"][data-j="0"][data-n="2"]'); await p.waitForTimeout(150);
  const obSc2 = await p.evaluate(sel => { const el = document.getElementById('overlay'), c = sel ? el.querySelector(sel) : el; return c.scrollTop; }, obSc && obSc.sel);
  await p.click('#overlay [data-act="ttlen"][data-g="kl8.a"][data-d="5"][data-j="0"][data-n="1"]'); await p.waitForTimeout(80);
  const obSc3 = await p.evaluate(sel => { const el = document.getElementById('overlay'), c = sel ? el.querySelector(sel) : el; return c.scrollTop; }, obSc && obSc.sel);
  await p.setViewportSize(vpKeep); await p.waitForTimeout(100);
  ok(!!obSc && obSc.top > 100 && Math.abs(obSc2 - obSc.top) < 5 && Math.abs(obSc3 - obSc.top) < 5, 'Assistent auf dem Handy: Klick auf einen Tag springt nicht nach oben ' + JSON.stringify([obSc, obSc2, obSc3]));
  // kl6 läuft in Strängen: Spur wählen, „–“ entfernt die Stunde wieder
  const di = () => p.evaluate(() => window.__mp.S.cls.kl6.groups[0].tt[0].lessons.filter(l => +l.day === 2).map(l => `${l.period}${l.track}${l.len === 2 ? '×2' : ''}`).join(','));
  await p.selectOption('#overlay [data-act="tttrack"][data-g="kl6.a"][data-d="2"][data-j="0"]', 'B'); await p.waitForTimeout(80);
  const ob0 = await di();
  await p.click('#overlay [data-act="ttlen"][data-g="kl6.a"][data-d="2"][data-j="0"][data-n="0"]'); await p.waitForTimeout(80);
  ok(ob0 === '1B' && await p.evaluate(n => window.__mp.S.cls.kl6.groups[0].tt[0].lessons.length === n, ttBefore), 'Spur wählbar, „–“ entfernt die Stunde wieder ' + ob0);
  // Doppelstunde und eine zweite Stunde am selben Tag (keine Doppelstunde, eigene Spur)
  const tday = (j, n) => p.click(`#overlay [data-act="ttlen"][data-g="kl6.a"][data-d="2"][data-j="${j}"][data-n="${n}"]`).then(() => p.waitForTimeout(60));
  await tday(0, 2); const ob1 = await di();
  const ob1ui = await p.evaluate(() => !!document.querySelector('#overlay [data-act="ttlen"][data-g="kl6.a"][data-d="2"][data-j="0"][data-n="2"][aria-pressed="true"]'));
  await p.click('#overlay [data-act="ttdayadd"][data-g="kl6.a"][data-d="2"]'); await p.waitForTimeout(60); const ob2 = await di();
  const ob2s = await p.evaluate(() => { const M = window.__mp; M.touch(); const d = M.schedule('kl6.a').slots.filter(s => s.date === '2026-11-17'); return d.map(s => s.track).join(''); });
  await tday(1, 0); const ob3 = await di();
  await tday(0, 0); const ob4 = await di();
  ok(ob1 === '1A×2' && ob1ui && ob2 === '1A×2,4B' && ob2s === 'AAB' && ob3 === '1A×2' && ob4 === '', 'Assistent: Doppelstunde je Tag, zweite Stunde am selben Tag in eigener Spur ' + JSON.stringify([ob1, ob1ui, ob2, ob2s, ob3, ob4]));
  await p.click('#overlay [data-act="obstep"][data-v="4"]'); await p.waitForTimeout(80);
  await p.click('#overlay [data-act="obdone"]'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => document.getElementById('overlay').hidden && window.__mp.S.settings.onboarded && JSON.stringify(window.__mp.cal().classes) === '["kl6","kl8"]'), 'Assistent beendet: Klassen festgelegt');
  // Lehrplan-Klasse (bisher alles Strang A): in Strängen werden die Lernbereiche abwechselnd A, B, A … vorbelegt
  const g9 = await p.evaluate(() => { const M = window.__mp, C = M.S.cls.gym9, keep = JSON.stringify(C);
    M.setClassMode('gym9', 'Stränge', true); const lbs = M.obLbs('gym9').map(x => x.lb);
    const st = lbs.map(lb => { const r = C.seq.find(y => (window.PLAN_DATA.classes.gym9.units[y.code] || {}).lb === lb); return r ? r.strand : '?'; }).join('');
    const pBuf = C.seq.every((r, i) => r.code !== 'P' || i === 0 || r.strand === C.seq.slice(0, i).reverse().find(y => window.PLAN_DATA.classes.gym9.units[y.code] && y.code !== 'P' && window.PLAN_DATA.classes.gym9.units[y.code].lb !== 'test').strand);
    M.S.cls.gym9 = JSON.parse(keep); M.touch(); return { st, pBuf }; });
  ok(/^ABAB/.test(g9.st) && g9.pBuf, 'In Strängen: Lernbereiche abwechselnd vorbelegt, Puffer folgen dem Lernbereich davor ' + JSON.stringify(g9));
  await p.evaluate(() => { window.__mp.UI.date = '2026-11-17'; window.dispatchEvent(new HashChangeEvent('hashchange')); }); await p.waitForTimeout(150);

  // Ausgangsplan: Kapazitäten wie bisher
  const r = await p.evaluate(() => { const m = window.__mp; const out = {};
    for (const k of ['kl6', 'kl8']) { const sc = m.schedule(k); out[k] = { cap: sc.cap, planned: sc.planned }; }
    return out; });
  console.log(JSON.stringify(r));
  ok(r.kl6.cap.A === r.kl6.planned.A, 'Kl. 6 geht auf');
  ok(r.kl8.cap.A === r.kl8.planned.A && r.kl8.cap.SOL > 0, 'Kl. 8 geht auf, SOL ab 26.10.');
  // Alle Klassen (unveränderte Vorlage): Klassenarbeiten am Termin, Rückgabe an einem späteren Tag, keine Lücken
  const allCls = await p.evaluate(async () => { const M = window.__mp, C = window.PLAN_DATA.classes, bad = [];
    for (const k of Object.keys(C)) {
      const g = k + '.a', sc = M.schedule(g), last = sc.slots.filter(s => s.lesson).reduce((m, s) => s.date > m ? s.date : m, '');
      const gaps = sc.slots.filter(s => s.track !== 'SOL' && !s.cancelled && !s.lesson && s.date <= last).length;
      const kas = M.lnDates(g).filter(x => !x.inLesson && /^KA\d$/.test(x.code));
      const off = kas.filter(x => !x.date || (x.pinned && x.date < x.pinned)).map(x => x.code);
      const rueck = sc.rows.filter(r => /^KA\d$/.test(r.code) && r.slots.length >= 2).filter(r => { const s = r.slots; return s[s.length - 1].date <= s[s.length - 2].date; }).map(r => r.code);
      if (gaps || kas.length !== 4 || off.length || rueck.length) bad.push({ k, gaps, n: kas.length, off, rueck });
    }
    return bad; });
  ok(allCls.length === 0, 'Alle 19 Klassen: Klassenarbeiten am Termin, Rückgabe später, keine Lücken ' + JSON.stringify(allCls));
  // Sequenz: fest terminierte Klassenarbeiten stehen nach Datum (KA1 … KA4), der Plan bleibt dabei gleich
  const kaOrder = await p.evaluate(() => { const M = window.__mp, out = {};
    for (const k of ['kl6', 'kl8', 'gym9']) {
      const g = k + '.a', fp = () => M.schedule(g).slots.map(s => s.lesson ? s.lesson.row.code + s.lesson.n : '-').join(',');
      const f0 = fp(); M.sortPinnedRows(g); const f1 = fp();
      out[k] = { order: M.S.cls[k].seq.filter(r => /^KA\d$/.test(r.code)).map(r => r.code).join(' '), same: f0 === f1, mode: M.S.cls[k].mode };
    }
    return out; });
  ok(Object.values(kaOrder).every(x => x.order === 'KA1 KA2 KA3 KA4' && x.same), 'Sequenz: Klassenarbeiten nach Termin geordnet (in Strängen und nacheinander), Plan unverändert ' + JSON.stringify(kaOrder));

  // Formelsatz: Formeln werden als <span class="m" data-tex> ausgezeichnet und mit MathJax als SVG gesetzt
  ok(await p.evaluate(() => { const h = document.createElement('div'); h.innerHTML = window.__mp.mx('2 1/4 + x² = 0,3̅'); const m = h.querySelector('span.m'); return m && m.dataset.tex === '2\\frac{1}{4} + x^{2} = 0{,}\\overline{3}'; }), 'Formel-Erkennung: gemischte Zahl, Hochzahl, Periode');
  ok(await p.evaluate(() => !window.__mp.mx('2*(x+1)^2').includes('span') && !window.__mp.mx('z. B. Skizze').includes('span')), 'CAS-Eingaben und Abkürzungen bleiben Text');
  const mjOk = await p.waitForFunction(() => window.MathJax && window.MathJax.tex2svg, null, { timeout: 20000 }).then(() => true, () => false);
  if (mjOk) {
    await p.waitForTimeout(300);
    ok(await p.evaluate(() => document.querySelectorAll('#main span.m.mj svg').length > 0 && document.querySelectorAll('#main span.m:not(.mj)').length === 0), 'MathJax setzt alle Formeln der Seite als SVG');
  } else console.log('info MathJax nicht erreichbar: Formeln bleiben als Text (MATHJAX_JS setzen, um den Satz zu testen)');

  // Design: Seitenleiste mit Logo, Kacheln, Lernübersicht
  ok((await p.$$eval('#nav a', as => as.map(a => a.textContent.replace(/[^A-Za-zäöü]/g, '')).join(' '))) === 'Heute Jahr Stoff Einstellungen', 'Navigation: Heute · Jahr · Stoff · Einstellungen');
  ok(await p.evaluate(() => [...document.querySelectorAll('.side img')].every(i => i.complete && i.naturalWidth > 0)), 'Logo und Felszeichen werden geladen');
  ok((await p.$$('.tside .tsbox')).length === 3 && /Demnächst/.test(await p.innerText('.tside')) && /Stand im Jahr/.test(await p.innerText('.tside')), 'Heute: Seitenleiste mit Demnächst, Stand im Jahr und Notiz');
  // Klassen-Umschalter oben
  ok((await p.$$('.tcard')).length === 1, 'Heute zeigt nur die gewählte Klasse');
  await p.click('#ctx [data-act="pickg"][data-g="kl8.a"]'); await p.waitForTimeout(100);
  ok((await p.innerText('.tcard h2')) === 'Klasse 8', 'Umschalter: Heute zeigt Klasse 8');
  for (const h of ['plan', 'sequenz', 'einheiten', 'lernuebersicht', 'einstellungen']) {
    await p.evaluate(h => location.hash = h, h); await p.waitForTimeout(150);
    ok((await p.innerText('main')).includes('Klasse 8'), `${h} folgt der gewählten Klasse`);
  }
  // Kontextleiste: nur eigene Klassen als Chips, aufsteigend (GYM vor OS); „Alle“ nur auf der Heute-Seite
  ok(!(await p.$('#ctx [data-g="all"]')) && !(await p.$('#ctx [data-act="type"]')), 'Außerhalb von Heute kein „Alle“, keine Schulart-Auswahl');
  await p.evaluate(() => location.hash = 'heute'); await p.waitForTimeout(100);
  const chipOrd = await p.evaluate(async () => { const M = window.__mp, keep = M.cal().classes.slice(); M.cal().classes = ['os7rs', 'kl8', 'gym5', 'kl6']; M.UI.todayAll = true; M.touch(); location.hash = 'heute'; window.dispatchEvent(new HashChangeEvent('hashchange'));
    await new Promise(r => setTimeout(r, 150));
    const out = { chips: [...document.querySelectorAll('#ctx [data-act="pickg"]')].map(b => b.dataset.g).join(','), cards: [...document.querySelectorAll('.tcard h2')].map(h => h.textContent).join(',') };
    M.cal().classes = keep; M.UI.todayAll = false; M.touch(); window.dispatchEvent(new HashChangeEvent('hashchange')); await new Promise(r => setTimeout(r, 100)); return out; });
  ok(chipOrd.chips === 'all,gym5.a,kl6.a,kl8.a,os7rs.a' && chipOrd.cards === 'GYM · Klasse 5,GYM · Klasse 6,GYM · Klasse 8,OS · Klasse 7 RS', 'Alle: Klassen aufsteigend, GYM vor OS ' + JSON.stringify(chipOrd));
  ok((await p.innerText('.tcard h2')) === 'Klasse 8', 'Klasse 8 bleibt gewählt');
  await p.click('#ctx [data-act="pickg"][data-g="all"]'); await p.waitForTimeout(100);
  ok((await p.$$('.tcard')).length === 2, 'Heute: „Alle“ zeigt beide');
  await p.click('#ctx [data-act="pickg"][data-g="kl8.a"]'); await p.waitForTimeout(100);
  ok((await p.$$('.tcard')).length === 1, 'Chip wählt wieder eine Klasse');

  // Stundenplan-Zeiträume
  await p.evaluate(() => location.hash = 'einstellungen'); await p.waitForTimeout(150);
  ok((await p.$$('.ttv')).length === 2, 'Kl. 8 hat zwei Stundenplan-Zeiträume');
  await p.screenshot({ path: path.join(OUT, 's_einstellungen.png'), fullPage: true });
  const capBefore = await p.evaluate(() => window.__mp.schedule('kl8').cap.A);
  await p.fill('#ttnewfrm', '2027-02-22'); await p.click('[data-act="ttnew"]'); await p.waitForTimeout(100);
  ok((await p.$$('.ttv')).length === 3, 'Neuer Zeitraum ab 22.02.2027 angelegt');
  // im neuen Zeitraum eine Stunde löschen -> weniger Kapazität
  const vid = await p.evaluate(() => window.__mp.S.cls.kl8.groups[0].tt.find(v => v.frm === '2027-02-22').id);
  await ttDel(vid, 0); await p.waitForTimeout(100);
  const capAfter = await p.evaluate(() => window.__mp.schedule('kl8').cap.A);
  ok(capAfter < capBefore, `Kapazität sinkt nach Stundenplanwechsel (${capBefore} -> ${capAfter})`);
  // Zeitraum ohne Unterricht
  await p.click('[data-act="offadd"]'); await p.waitForTimeout(50);
  await p.fill('[data-act="off"][data-i="0"][data-f="name"]', 'Praktikum'); await p.dispatchEvent('[data-act="off"][data-i="0"][data-f="name"]', 'change');
  await p.fill('[data-act="off"][data-i="0"][data-f="frm"]', '2027-03-01'); await p.dispatchEvent('[data-act="off"][data-i="0"][data-f="frm"]', 'change');
  await p.fill('[data-act="off"][data-i="0"][data-f="to"]', '2027-03-05'); await p.dispatchEvent('[data-act="off"][data-i="0"][data-f="to"]', 'change');
  await p.waitForTimeout(100);
  const off = await p.evaluate(() => { const sc = window.__mp.schedule('kl8'); return [sc.dayInfo['2027-03-02'], (sc.byDate['2027-03-02'] || []).length, sc.cap.A]; });
  ok(off[0] && off[0].note === 'Praktikum' && off[1] === 0 && off[2] < capAfter, 'Praktikumswoche: kein Unterricht, Kapazität sinkt');

  // Migration alter Stundenpläne
  const mig = await p.evaluate(() => window.__mp.ttFromLegacy([{ day: 1, period: 2, track: 'A' }, { day: 5, period: 3, track: 'B', to: '2026-10-25' }, { day: 5, period: 3, track: 'SOL', frm: '2026-10-26' }], '2026-08-17')
    .map(v => v.frm + ':' + v.lessons.map(l => l.day + l.track).join(',')));
  ok(JSON.stringify(mig) === JSON.stringify(['2026-08-17:1A,5B', '2026-10-26:1A,5SOL']), 'Alte Stundenplanzeilen werden zu Zeiträumen: ' + mig.join(' | '));
  const migS = await p.evaluate(() => { const m = window.__mp; const keep = JSON.stringify(m.S.settings);
    m.applyDoc('settings', { calendar: { start: '2026-08-17', end: '2027-07-09', holidays: [], free: [] }, engineStart: '2026-11-01', retention: 0.85 });
    const y = m.S.settings.years; const res = [y.length, y[0].id, y[0].legacyDocs, y[0].engineStart, m.S.settings.retention];
    m.applyDoc('settings', JSON.parse(keep)); return res; });
  const plMig = await p.evaluate(() => { const m = window.__mp; const keep = JSON.stringify(m.S.settings);
    const base = JSON.parse(keep); delete base.pl10;
    m.applyDoc('settings', Object.assign({}, base, { perLesson: 5 })); const a = m.S.settings.perLesson;
    m.applyDoc('settings', Object.assign({}, base, { perLesson: 7 })); const b = m.S.settings.perLesson;
    m.applyDoc('settings', Object.assign({}, base, { perLesson: 5, pl10: true })); const c = m.S.settings.perLesson;
    m.applyDoc('settings', JSON.parse(keep)); return [a, b, c, m.S.settings.perLesson]; });
  ok(plMig.join() === '10,7,5,10', 'Wiederholungen pro Stunde: Standard 10, alter Standard 5 wird einmal auf 10 gehoben ' + plMig.join());
  ok(JSON.stringify(migS) === JSON.stringify([1, '2026-27', true, '2026-11-01', 0.85]), 'Alte Einstellungen werden zum Schuljahr 2026/27');

  // Ferien Sachsen: eingebaute Termine ergeben genau den bisherigen Kalender
  const fer = await p.evaluate(() => { const m = window.__mp; const y = m.sachsenYear(2026, window.PLAN_DATA.ferienSN); const c = window.PLAN_DATA.calendar;
    const key = o => JSON.stringify([o.start, o.end, o.holidays.map(h => [h.name, h.frm, h.to]), o.free.map(f => f.date)]);
    return [key(y) === key(c), JSON.stringify(m.sachsenYear(2027, window.PLAN_DATA.ferienSN))]; });
  ok(fer[0], 'Ferien Sachsen 2026/27 aus den eingebauten Daten = bisheriger Kalender');
  console.log('     2027/28:', fer[1]);

  // Neues Schuljahr anlegen
  await p.selectOption('#newyear', '2027-28'); await p.click('[data-act="yearadd"]'); await p.waitForTimeout(300);
  const ny = await p.evaluate(() => { const m = window.__mp; const Y = m.cal(); const sc = m.schedule('kl8');
    return { id: Y.id, start: Y.start, end: Y.end, hol: Y.holidays.length, tt: m.S.cls.kl8.groups[0].tt.map(v => v.frm + ':' + v.lessons.length), off: m.S.cls.kl8.groups[0].off.length, cap: sc.cap, planned: sc.planned, years: m.S.settings.years.map(y => y.id) }; });
  console.log('     ', JSON.stringify(ny));
  ok(ny.id === '2027-28' && ny.start === '2027-08-23' && ny.end === '2028-07-21', 'Schuljahr 2027/28 mit Ferien Sachsen angelegt');
  ok(ny.tt.length === 1 && ny.tt[0] === '2027-08-23:3' && ny.off === 0, 'Letzter Stundenplan übernommen, ab Schuljahresbeginn');
  ok((await p.inputValue('#yearsel')) === '2027-28', 'Schuljahr-Auswahl oben zeigt 2027/28');
  await p.selectOption('#yearsel', '2026-27'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => window.__mp.cal().id === '2026-27'), 'Zurück zu 2026/27');

  // Ferienimport ins aktuelle Jahr
  await p.evaluate(() => { window.__mp.cal().holidays = []; window.__mp.cal().free = []; location.hash = 'heute'; location.hash = 'einstellungen'; });
  await p.waitForTimeout(150);
  await p.click('[data-act="confirm"][data-v="ferien"]'); await p.waitForTimeout(50);
  await p.click('[data-act="ferien"]'); await p.waitForTimeout(200);
  ok(await p.evaluate(() => window.__mp.cal().holidays.length === 5 && window.__mp.cal().free.length === 5), 'Ferien Sachsen importieren füllt Ferien und freie Tage (mit zwei HA-Tagen)');
  // HA-Tage: die zwei Schultage nach dem Buß- und Bettag, in jedem Schuljahr; einmalig auch in gespeicherten Jahren
  const ha = await p.evaluate(() => { const M = window.__mp, src = window.PLAN_DATA.ferienSN, out = {};
    for (const y0 of [2025, 2026, 2027, 2028, 2029]) { const Y = M.sachsenYear(y0, src); if (!Y) continue;
      const bb = Y.free.find(f => /Buß/.test(f.name)), h = Y.free.filter(f => f.name === 'HA-Tag').map(f => f.date);
      out[y0] = bb && h.length === 2 && h[0] > bb.date && new Date(h[0]).getDay() !== 0 ? h.join('+') : 'FEHLT'; }
    const keep = JSON.parse(JSON.stringify(M.S.settings)), old = JSON.parse(JSON.stringify(keep));
    old.years.forEach(y => { delete y.haDays; y.free = y.free.filter(f => f.name !== 'HA-Tag'); });
    M.applyDoc('settings', old); const mig = M.S.settings.years.find(y => y.id === '2026-27').free.filter(f => f.name === 'HA-Tag').map(f => f.date).join('+');
    const del = { free: [{ date: '2026-11-18', name: 'Buß- und Bettag' }], holidays: [], haDays: true }; M.addHaDays(del);
    M.S.settings = keep; M.touch();
    return { out, mig, keepDeleted: del.free.length === 1 }; });
  ok(Object.values(ha.out).length === 5 && !Object.values(ha.out).includes('FEHLT') && ha.out[2026] === '2026-11-19+2026-11-20' && ha.mig === '2026-11-19+2026-11-20' && ha.keepDeleted, 'HA-Tage nach dem Buß- und Bettag in allen Schuljahren, gespeicherte Jahre einmal ergänzt ' + JSON.stringify(ha));

  for (const h of ['heute', 'plan', 'sequenz', 'einheiten', 'lernuebersicht', 'u-kl8-3']) { await p.evaluate(h => location.hash = h, h); await p.waitForTimeout(200); await p.screenshot({ path: path.join(OUT, `s_${h === 'heute' ? 'today' : h === 'lernuebersicht' ? 'engine' : h}.png`) }); }
  await p.evaluate(() => { location.hash = 'heute'; }); await p.waitForTimeout(200);
  const before = await p.evaluate(() => JSON.stringify(window.__mp.S.cls.kl8.groups[0].adj));
  const btn = await p.$('[data-act="addhour"]'); if (btn) { await btn.click(); await p.waitForTimeout(100); }
  const after = await p.evaluate(() => JSON.stringify(window.__mp.S.cls.kl8.groups[0].adj));
  ok(!btn || before !== after, 'Einheit braucht 1 Std. mehr');
  await p.setViewportSize({ width: 400, height: 800 }); await p.waitForTimeout(200);
  const sw = await p.evaluate(() => document.documentElement.scrollWidth);
  ok(sw <= 400, 'Keine horizontale Scrollbar bei 400 px (' + sw + ')');
  await p.screenshot({ path: path.join(OUT, 's_mobile.png') });
  // Parallelklassen: gemeinsame Sequenz, eigener Stundenplan, eigene Abweichungen und eigener Lernstand
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.evaluate(() => location.hash = 'einstellungen'); await p.waitForTimeout(150);
  await p.selectOption('[data-act="gcount"][data-k="kl8"]', '2'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => window.__mp.S.cls.kl8.groups.length === 2), 'Parallelklasse 8b angelegt');
  await p.fill('[data-act="gname"][data-g="kl8.a"]', '8a'); await p.dispatchEvent('[data-act="gname"][data-g="kl8.a"]', 'change');
  await p.fill('[data-act="gname"][data-g="kl8.b"]', '8b'); await p.dispatchEvent('[data-act="gname"][data-g="kl8.b"]', 'change'); await p.waitForTimeout(100);
  ok((await p.innerText('#ctx')).includes('8a') && (await p.innerText('#ctx')).includes('8b'), 'Leiste zeigt 8a | 8b');
  ok(await p.evaluate(() => window.__mp.UI.gid.kl8 === 'b'), 'Neue Parallelklasse ist gewählt');
  await p.screenshot({ path: path.join(OUT, 's_parallel.png'), fullPage: true });
  // Stundenplan nur für 8b ändern: erste Stunde des letzten Zeitraums löschen
  const vb = await p.evaluate(() => { const g = window.__mp.S.cls.kl8.groups[1]; return g.tt[g.tt.length - 1].id; });
  await ttDel(vb, 1); await p.waitForTimeout(100);
  const caps = await p.evaluate(() => [window.__mp.schedule('kl8.a').cap.A, window.__mp.schedule('kl8.b').cap.A, window.__mp.S.cls.kl8.groups[0].tt.map(v => v.lessons.length).join()]);
  ok(caps[1] < caps[0], `Eigener Stundenplan: 8b hat weniger Stunden (${caps[0]} / ${caps[1]}), 8a unverändert (${caps[2]})`);
  // Sequenz einmal ändern -> beide folgen
  await p.evaluate(() => location.hash = 'sequenz'); await p.waitForTimeout(150);
  const pl0 = await p.evaluate(() => [window.__mp.schedule('kl8.a').planned.A, window.__mp.schedule('kl8.b').planned.A]);
  await p.click('[data-act="hrs"][data-i="1"][data-n="1"]'); await p.waitForTimeout(100);
  const pl1 = await p.evaluate(() => [window.__mp.schedule('kl8.a').planned.A, window.__mp.schedule('kl8.b').planned.A]);
  ok(pl1[0] === pl0[0] + 1 && pl1[1] === pl0[1] + 1, 'Gemeinsame Sequenz: +1 Std. wirkt in 8a und 8b');
  // Mehrbedarf nur in 8b
  await p.evaluate(() => { window.__mp.UI.date = '2026-11-17'; location.hash = 'heute'; }); await p.waitForTimeout(150);
  const hb = await p.$('[data-act="addhour"]');
  if (hb) { await hb.click(); await p.waitForTimeout(100); }
  const adj = await p.evaluate(() => [JSON.stringify(window.__mp.S.cls.kl8.groups[0].adj), Object.keys(window.__mp.S.cls.kl8.groups[1].adj).length]);
  ok(!hb || adj[1] > 0, 'Mehrbedarf in 8b wird als Abweichung von 8b gespeichert');
  await p.evaluate(() => location.hash = 'sequenz'); await p.waitForTimeout(150);
  ok(!hb || (await p.innerText('main')).includes('8b: +1'), 'Sequenz zeigt die Abweichung „8b: +1“');
  // Lernstand je Parallelklasse
  await p.evaluate(() => { const m = window.__mp; m.UI.date = '2027-01-20'; location.hash = 'heute'; }); await p.waitForTimeout(150);
  const rv = await p.$('[data-act="reveal"]');
  if (rv) { await rv.click(); await p.waitForTimeout(80); await p.click('[data-act="rate"][data-g="3"]'); await p.waitForTimeout(80); }
  const eng = await p.evaluate(() => [Object.keys(window.__mp.S.eng['kl8.a'].cards).length, Object.keys(window.__mp.S.eng['kl8.b'].cards).length]);
  ok(!rv || eng[1] > eng[0], `Bewertung landet nur im Lernstand von 8b (${eng[0]} / ${eng[1]})`);
  await p.click('#ctx [data-act="pickg"][data-g="all"]'); await p.waitForTimeout(100);
  ok((await p.$$('.tcard')).length === 3 && (await p.$$eval('#ctx [data-act="pickg"]', bs => bs.map(b => b.dataset.g).join())) === 'all,kl6.a,kl8.a,kl8.b', 'Alle meine Klassen: Klasse 6, 8a, 8b');
  await p.click('#ctx [data-act="pickg"][data-g="kl8.a"]'); await p.waitForTimeout(100);
  ok((await p.innerText('.tcard h2')) === '8a', 'Umschalten auf 8a');
  // Meine Klassen: Klasse 6 abwählen
  await p.evaluate(() => location.hash = 'einstellungen'); await p.waitForTimeout(150);
  await p.uncheck('[data-act="mine"][data-k="kl6"]'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => JSON.stringify(window.__mp.cal().classes) === '["kl8"]'), 'Meine Klassen 2026/27: nur Klasse 8');
  ok(!(await p.$('#ctx [data-g="kl6.a"]')), 'Leiste: Klasse 6 nicht mehr da');
  await p.evaluate(() => location.hash = 'heute'); await p.waitForTimeout(150);
  await p.click('#ctx [data-act="pickg"][data-g="all"]'); await p.waitForTimeout(100);
  ok(JSON.stringify(await p.$$eval('.tcard h2', hs => hs.map(h => h.textContent))) === JSON.stringify(['GYM · 8a', 'GYM · 8b']), 'Alle meine Klassen: nur 8a und 8b');
  await p.click('#ctx [data-act="pickg"][data-g="kl8.a"]'); await p.waitForTimeout(100);
  await p.evaluate(() => location.hash = 'einstellungen'); await p.waitForTimeout(150);
  await p.selectOption('[data-act="gcount"][data-k="kl8"]', '1'); await p.waitForTimeout(100);
  ok(await p.$('[data-act="gdel"][data-k="kl8"]') !== null, 'Zurück auf 1 Klasse fragt nach');
  await p.click('[data-act="confirm"][data-v=""]'); await p.waitForTimeout(100);
  await p.check('[data-act="mine"][data-k="kl6"]'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => window.__mp.S.cls.kl8.groups.length === 2 && window.__mp.cal().classes.length === 2), 'Klasse 6 wieder dabei, 8b bleibt erhalten');
  await p.screenshot({ path: path.join(OUT, 's_meineklassen.png'), fullPage: true });

  await p.waitForTimeout(900);

  // Quiz im Vollbild, am Ende zurück
  await p.evaluate(() => { window.__mp.UI.date = '2027-01-20'; location.hash = 'heute'; }); await p.waitForTimeout(150);
  const qb = await p.$('[data-act="quiz"]');
  if (qb) {
    await qb.click(); await p.waitForTimeout(300);
    ok(await p.evaluate(() => document.fullscreenElement && document.fullscreenElement.id === 'overlay'), 'Quiz öffnet im Vollbild');
    for (let i = 0; i < 20; i++) {
      if (await p.$('.ov-card.quiz h2')) break;
      await p.keyboard.press('Space'); await p.waitForTimeout(60); await p.keyboard.press('3'); await p.waitForTimeout(120);
    }
    await p.waitForTimeout(300);
    ok(await p.evaluate(() => !document.fullscreenElement) && (await p.innerText('#overlay')).includes('Fertig'), 'Am Ende des Quiz zurück im normalen Modus');
    await p.click('#overlay [data-act="ovclose"]'); await p.waitForTimeout(100);
    // Abbrechen mitten im Quiz verlässt das Vollbild ebenfalls
    const qb2 = await p.$('[data-act="quiz"]');
    if (qb2) { await qb2.click(); await p.waitForTimeout(300); await p.click('#overlay [data-act="ovclose"]'); await p.waitForTimeout(300);
      ok(await p.evaluate(() => !document.fullscreenElement && document.getElementById('overlay').hidden), 'Quiz schließen verlässt das Vollbild'); }
  } else ok(false, 'Quiz-Knopf fehlt');

  // Schwierigkeitsstufen nach Stabilität
  const lv = await p.evaluate(() => {
    const m = window.__mp, g = 'kl8.a', d = '2027-01-20', es0 = m.engineState(g, d), x0 = es0.list.find(x => x.a.q2);
    if (!x0) return ['kein Atom'];
    const id = x0.a.id, E = m.S.eng[g], keep = E.cards[id];
    const t = c => { if (c) E.cards[id] = c; else delete E.cards[id]; m.S.cls.kl8.atoms = Object.assign({}, m.S.cls.kl8.atoms); window.__mp.touch && 0; return null; };
    const at = (c) => { t(c); const L = m.__lv(g, d, id); return L; };
    const r = [at(null), at({ s: 10, d: 5, reps: 3, lapses: 0, last: '2027-01-15', due: '2027-01-25' }), at({ s: 40, d: 5, reps: 5, lapses: 0, last: '2027-01-18', due: '2027-02-28' }), at({ s: 40, d: 5, reps: 5, lapses: 1, last: '2027-01-18', due: '2027-02-28', lastG: 1 })];
    t(keep); return r;
  });
  ok(JSON.stringify(lv.map(x => x && x.l)) === JSON.stringify([1, 2, 3, 1]), 'Stufe nach Stabilität: neu 1, 10 Tage 2, 40 Tage 3, nach „Nochmal“ 1 ' + JSON.stringify(lv.map(x => x && x.q)));

  // Aufgabengeneratoren aus Anemo: Atome mit Feld g bekommen erzeugte Aufgaben statt fester Fragen
  const gen = await p.evaluate(() => { const M = window.__mp, A = window.ANEMO, C = window.PLAN_DATA.classes;
    if (!A) return { err: 'generators.js nicht geladen' };
    const withG = Object.values(C).flatMap(c => Object.values(c.units).flatMap(u => u.atoms)).filter(a => a.g);
    const g = 'kl8.a', d = '2027-01-20', x = M.engineState(g, d).list.find(y => y.a.g);
    if (!x) return { err: 'kein Atom mit Generator in kl8' };
    const t1 = M.shownTask(g, x.a, 1), t1b = M.shownTask(g, x.a, 1), sk = g + '|' + x.a.id;
    let fresh = false; for (let i = 0; i < 5 && !fresh; i++) { M.genSeq[sk] = (M.genSeq[sk] || 0) + 1; fresh = M.shownTask(g, x.a, 1).g !== t1.g; }
    return { ids: A.ids.length, withG: withG.length, missing: withG.flatMap(a => [].concat(a.g)).filter(id => !A.hasGenerator(id)).length,
      stable: t1.g === t1b.g, fresh, levels: [1, 2, 3].map(l => { const t = M.shownTask(g, x.a, l); return t.l === l && !!t.g && !!t.g.prompt; }) }; });
  ok(gen.ids === 194 && gen.withG > 300 && gen.missing === 0 && gen.stable && gen.fresh && gen.levels.every(Boolean), 'Generatoren: 194 geladen, über 300 Atome zugeordnet, Aufgabe bleibt stehen, „Neue Aufgabe“ erzeugt eine andere, alle drei Stufen ' + JSON.stringify(gen));
  // Quiz zeigt erzeugte Aufgabe, N erzeugt eine neue, Lösung mit Antwort
  const qd = await p.evaluate(() => { const M = window.__mp, g = 'kl8.a';
    // ein Tag, an dem die heutige Wiederholung ein Atom mit Generator enthält
    for (let t = Date.parse('2026-10-01'); t < Date.parse('2027-06-30'); t += 864e5) { const d = new Date(t).toISOString().slice(0, 10);
      if (M.engineState(g, d).pick.some(x => M.hasGen(x.a))) { M.UI.cls = 'kl8'; M.UI.gid.kl8 = 'a'; M.UI.date = d; location.hash = 'lernuebersicht'; return d; } }
    return null; });
  await p.waitForTimeout(200);
  const qb3 = await p.$('[data-act="quiz"]');
  if (qb3) {
    await qb3.click(); await p.waitForTimeout(300);
    let found = false;
    for (let i = 0; i < 20 && !found; i++) {
      if (await p.$('.ov-card.quiz h2')) break;
      if (await p.$('.qq.gen')) { found = true; break; }
      await p.keyboard.press('Space'); await p.waitForTimeout(60); await p.keyboard.press('3'); await p.waitForTimeout(120);
    }
    if (found) {
      const q1 = await p.innerText('.qq.gen'); let q2 = q1;
      for (let i = 0; i < 5 && q2 === q1; i++) { await p.keyboard.press('n'); await p.waitForTimeout(120); q2 = await p.innerText('.qq.gen'); }
      await p.keyboard.press('Space'); await p.waitForTimeout(150);
      const ans = await p.$('.qa.gen .gans'), mathOk = await p.evaluate(() => !document.querySelector('.qq.gen span.m:not(.mj)') || !window.MathJax || !window.MathJax.tex2svg);
      ok(q1 !== q2 && !!ans && mathOk, 'Quiz: erzeugte Aufgabe, N tauscht sie aus, Lösung wird angezeigt, Formeln gesetzt ' + JSON.stringify([q1.slice(0, 60), q2.slice(0, 60)]));
      await p.screenshot({ path: path.join(OUT, 's_quiz_generator.png') });
    } else ok(false, 'Quiz enthält keine erzeugte Aufgabe');
    await p.click('#overlay [data-act="ovclose"]'); await p.waitForTimeout(200);
  } else ok(false, 'Quiz-Knopf fehlt (Lernübersicht)');
  // Atom-Editor: Generator wählbar; „feste Fragen“ schaltet ihn ab, Zurücksetzen holt die Vorlage zurück
  await p.evaluate(() => { window.__mp.UI.cls = 'kl8'; location.hash = 'u-kl8-' + window.PLAN_DATA.classes.kl8.unitOrder.indexOf('T2'); }); await p.waitForTimeout(200);
  await p.click('[data-act="atomedit"][data-id="T2.2"]'); await p.waitForTimeout(150);
  const selV = await p.$eval('.aform select[name="g"]', s => s.value);
  await p.selectOption('.aform select[name="g"]', ''); await p.click('.aform button[type="submit"]'); await p.waitForTimeout(200);
  const offG = await p.evaluate(() => { const a = window.__mp.atomsOf('kl8', 'T2').find(a => a.id === 'T2.2'); return [a.g, window.__mp.hasGen(a)]; });
  await p.click('[data-act="atomreset"][data-code="T2"]'); await p.waitForTimeout(200);
  const backG = await p.evaluate(() => window.__mp.hasGen(window.__mp.atomsOf('kl8', 'T2').find(a => a.id === 'T2.2')));
  ok(selV === 'algebra__ausmultiplizieren_distributiv' && offG[0] === '' && offG[1] === false && backG, 'Atom-Editor: Generator auswählen und abschalten, Zurücksetzen stellt ihn wieder her ' + JSON.stringify([selV, offG, backG]));

  // Doppelstunden: in der Einheit und auf der Heute-Seite ein Block; Atome zwischen Stunden verschieben
  const dsetup = await p.evaluate(() => { const M = window.__mp, G = M.S.cls.kl6.groups[0];
    window.__ttKeep = JSON.stringify(G.tt);
    G.tt = [{ id: 'dbl', frm: M.cal().start, lessons: [{ day: 1, period: 3, track: 'A' }, { day: 3, period: 2, track: 'B' }, { day: 4, period: 3, len: 2, track: 'A' }] }];
    M.UI.cls = 'kl6'; M.UI.type = 'gym'; M.UI.gid.kl6 = 'a'; M.touch();
    const sc = M.schedule('kl6.a'), pair = sc.slots.find((s, i) => { const n = sc.slots[i + 1]; return n && n.date === s.date && s.lesson && n.lesson && s.lesson.row === n.lesson.row && s.track === 'A'; });
    return { blocks: M.unitBlocks('kl6.a', 'A1').blocks, day: pair && pair.date, code: pair && pair.lesson.row.code }; });
  ok(JSON.stringify(dsetup.blocks) === '[[1],[2,3],[4],[5]]' && !!dsetup.day, 'Doppelstunde: Stunden 2 und 3 von A1 bilden einen Block ' + JSON.stringify(dsetup));
  await p.evaluate(() => { location.hash = 'u-kl6-' + window.PLAN_DATA.classes.kl6.unitOrder.indexOf('A1'); }); await p.waitForTimeout(200);
  const ublk = await p.evaluate(() => { const L = [...document.querySelectorAll('.lesson[data-drop]')]; return { n: L.length, dbl: document.querySelectorAll('.lesson.dbl').length, dates: L.map(x => x.querySelector('.lhead .lwhen').textContent.trim()) }; });
  ok(ublk.n === 4 && ublk.dbl === 1 && new Set(ublk.dates.map(d => d.slice(0, 11))).size === 4, 'Einheit: jeder Block mit eigenem Termin, Doppelstunde einmal ' + JSON.stringify(ublk));
  // ↑ schiebt das erste Atom der Doppelstunde in Stunde 1, Ziehen schiebt es zurück
  const mv1 = await p.evaluate(() => { const b = document.querySelector('.lesson.dbl [data-act="atommove"][data-l="1"]'); const id = b.dataset.id; b.click(); return { id, l: window.__mp.atomsOf('kl6', 'A1').find(a => a.id === id).l }; });
  await p.waitForTimeout(200);
  await p.dragAndDrop(`li.atom[data-id="${mv1.id}"]`, '.lesson.dbl', { targetPosition: { x: 40, y: 12 } });
  await p.waitForTimeout(200);
  const mv2 = await p.evaluate(id => window.__mp.atomsOf('kl6', 'A1').find(a => a.id === id).l, mv1.id);
  ok(mv1.l === 1 && mv2 === 2, 'Atom verschieben: ↑ in die vorige Stunde, Ziehen zurück in die Doppelstunde ' + JSON.stringify([mv1, mv2]));
  await p.click('[data-act="atomreset"][data-code="A1"]'); await p.waitForTimeout(150);
  // Heute: eine Doppelstunde derselben Einheit ist ein Block; gehalten und Ausfall gelten für beide Schulstunden
  await p.evaluate(d => { window.__mp.UI.date = d; location.hash = 'heute'; }, dsetup.day); await p.waitForTimeout(200);
  const dhb = await p.evaluate(() => { const sl = [...document.querySelectorAll('.tcard .slot')]; const d = sl.find(x => { const b = x.querySelector('[data-act="done"]'), t = x.querySelector('.per'); return b && b.dataset.key.includes(',') && t && /^Doppel/.test(t.textContent) && !/Std\./.test(t.textContent); }); return { n: sl.length, keys: d ? d.querySelector('[data-act="done"]').dataset.key : null, title: d ? d.querySelector('.stitle').textContent : '' }; });
  await p.click('.tcard .slot [data-act="done"][data-key*=","]'); await p.waitForTimeout(150);
  const dhd = await p.evaluate(k => k.split(',').every(x => window.__mp.S.cls.kl6.groups[0].done[x]), dhb.keys);
  await p.click('.tcard .slot [data-act="cancel"][data-key*=","]'); await p.waitForTimeout(150);
  const dhc = await p.evaluate(k => k.split(',').every(x => window.__mp.S.cls.kl6.groups[0].cancelled[x]), dhb.keys);
  await p.click('.tcard .slot.x [data-act="cancel"]'); await p.waitForTimeout(150);
  const dhr = await p.evaluate(k => k.split(',').every(x => !window.__mp.S.cls.kl6.groups[0].cancelled[x]), dhb.keys);
  ok(!!dhb.keys && dhb.keys.split(',').length === 2 && /Stunde \d+–\d+ von/.test(dhb.title) && dhd && dhc && dhr, 'Heute: Doppelstunde als ein Block, gehalten, Ausfall und Rücknahme für beide Schulstunden ' + JSON.stringify([dhb, dhd, dhc, dhr]));
  // Rückgabe nie in derselben Doppelstunde wie die Arbeit; Dauer 45/90 min ändert die Stunden in der Sequenz
  const rueck = await p.evaluate(() => { const M = window.__mp, C = M.S.cls.kl6, row = C.seq.find(x => x.code === 'KA1');
    const keepPin = JSON.stringify(C.groups[0].pin), keepDur = JSON.stringify(C.lnDur || {});
    const look = () => { const sc = M.schedule('kl6.a'), r = sc.rows.find(x => x.id === row.id), u = window.__mp.lnDurOf('kl6', 'KA1');
      const ai = r.slots.filter((s, i) => !/Wiederholung|Rückgabe/.test(M.lessonInfo('kl6.a', s.lesson).title)), rv = r.slots[r.slots.length - 1];
      return { dates: r.slots.map(s => s.date + '/' + s.period), arbeit: ai.map(s => s.date), rueck: rv.date, hours: C.seq.find(x => x.id === row.id).hours, dur: u }; };
    M.setLnDate('kl6.a', row.id, '2026-10-08'); const a = look();
    M.setLnDur('kl6', 'KA1', 90); const b = look();
    M.setLnDur('kl6', 'KA1', 45); const c = look();
    C.groups[0].pin = JSON.parse(keepPin); C.lnDur = JSON.parse(keepDur); M.touch();
    return { a, b, c }; });
  ok(rueck.a.rueck > rueck.a.arbeit[0] && rueck.a.hours === 3 && rueck.b.hours === 4 && rueck.b.dur === 90 && rueck.b.arbeit.length === 2 && rueck.b.arbeit[0] === rueck.b.arbeit[1] && rueck.b.rueck > rueck.b.arbeit[1] && rueck.c.hours === 3,
    'Klassenarbeit in der Doppelstunde: Rückgabe frühestens am nächsten Unterrichtstag, 90 min belegen die Doppelstunde, Sequenz wächst und schrumpft ' + JSON.stringify(rueck));
  // Kontrollen belegen Stunden: 30 min = keine neuen Atome (Einheit +1 Std.), 20 min = höchstens ein neues Atom
  const kkCap = await p.evaluate(() => { const M = window.__mp, C = M.S.cls.kl6, g = 'kl6.a';
    const base = M.schedule(g).rows.find(r => r.code === 'A1'), h0 = base.hours, nAtoms = M.atomsOf('kl6', 'A1').length;
    C.checks = [{ id: 'k1', kind: 'test', title: 'A', code: 'A1', n: 1, dur: 30 }, { id: 'k2', kind: 'kk', title: 'B', code: 'A1', n: 2, dur: 20 }]; M.touch();
    const sc = M.schedule(g), r = sc.rows.find(x => x.code === 'A1');
    const perLesson = r.slots.map((s, i) => M.lessonInfo(g, { row: r, n: i + 1 }).atoms.length);
    const introduced = M.atomsOf('kl6', 'A1').filter(a => sc.intro[a.id]).length;
    return { h0, h1: r.hours, extra: r.extra, perLesson, nAtoms, introduced, rawL2: M.atomsOf('kl6', 'A1').filter(a => a.l === 2).length }; });
  await p.evaluate(() => { location.hash = 'u-kl6-' + window.PLAN_DATA.classes.kl6.unitOrder.indexOf('A1'); }); await p.waitForTimeout(250);
  const kkUi = await p.evaluate(() => ({ rest: [...document.querySelectorAll('.lcheck')].map(e => e.textContent.replace(/\s+/g, ' ')), notes: [...document.querySelectorAll('.capnote')].map(e => e.textContent), moved: document.querySelectorAll('.atom.moved').length }));
  await p.evaluate(() => { window.__mp.S.cls.kl6.checks = []; window.__mp.touch(); });
  ok(kkCap.h1 === kkCap.h0 + 1 && kkCap.extra === 1 && kkCap.perLesson[0] === 0 && kkCap.perLesson[1] <= 1 && kkCap.introduced === kkCap.nAtoms && kkUi.notes.length === 2 && kkUi.moved > 0 && kkUi.rest.some(t => t.includes('noch 15 min')),
    'Kontrollen belegen Stunden: 30 min ohne neue Atome (Einheit +1 Std.), 20 min höchstens ein Atom, kein Atom geht verloren ' + JSON.stringify([kkCap, kkUi]));
  await p.evaluate(() => { const M = window.__mp, G = M.S.cls.kl6.groups[0]; G.tt = JSON.parse(window.__ttKeep); G.done = {}; M.touch(); });
  // Einheit: Titel einer Stunde ändern (eigener Titel, auch auf der Heute-Seite), zurück zur Vorlage; + Stunde hinzufügen unten
  await p.evaluate(() => { location.hash = 'heute'; location.hash = 'u-kl6-' + window.PLAN_DATA.classes.kl6.unitOrder.indexOf('A1'); }); await p.waitForTimeout(250);
  const lt0 = await p.evaluate(() => window.__mp.stTitle('kl6', 'A1', 2));
  await p.click('[data-act="ltedit"][data-code="A1"][data-n="2"]'); await p.waitForTimeout(150);
  await p.fill('.ltinp', 'Brüche am Zahlenstrahl'); await p.press('.ltinp', 'Enter'); await p.waitForTimeout(200);
  const lt1 = await p.evaluate(() => { const M = window.__mp, sc = M.schedule('kl6.a'), r = sc.rows.find(x => x.code === 'A1'), s = r.slots[1];
    return { t: M.stTitle('kl6', 'A1', 2), ui: [...document.querySelectorAll('.lesson .ltitle')].some(e => e.textContent.includes('Brüche am Zahlenstrahl')), info: M.lessonInfo('kl6.a', s.lesson).title, pill: !!document.querySelector('.ltitle .lown') }; });
  await p.click('[data-act="ltedit"][data-code="A1"][data-n="2"]'); await p.waitForTimeout(150);
  await p.click('[data-act="ltreset"]'); await p.waitForTimeout(200);
  const lt2 = await p.evaluate(() => [window.__mp.stTitle('kl6', 'A1', 2), JSON.stringify(window.__mp.S.cls.kl6.lt || {})]);
  ok(lt1.t === 'Brüche am Zahlenstrahl' && lt1.ui && lt1.info === 'Brüche am Zahlenstrahl' && lt1.pill && lt2[0] === lt0 && lt2[1] === '{}',
    'Einheit: Titel einer Stunde ändern (auch Heute-Seite) und zurück zur Vorlage ' + JSON.stringify([lt0, lt1, lt2]));
  const uxB0 = await p.evaluate(() => window.__mp.S.cls.kl6.seq.find(r => r.code === 'A1').hours);
  await p.click('[data-act="uhradd"]'); await p.waitForTimeout(200);
  const uxB1 = await p.evaluate(() => [window.__mp.S.cls.kl6.seq.find(r => r.code === 'A1').hours, document.querySelectorAll('.lessons-list .lesson').length, document.getElementById('toast').textContent]);
  await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(150);
  const uxB2 = await p.evaluate(() => window.__mp.S.cls.kl6.seq.find(r => r.code === 'A1').hours);
  ok(uxB1[0] === uxB0 + 1 && uxB2 === uxB0 && /hat jetzt/.test(uxB1[2]), 'Einheit: „+ Stunde hinzufügen“ unten, rückgängig ' + JSON.stringify([uxB0, uxB1, uxB2]));
  // Seitenwechsel über die Navigation beginnt oben, auch beim erneuten Klick auf die offene Seite
  await p.evaluate(() => { location.hash = 'einheiten'; }); await p.waitForTimeout(150);
  await p.evaluate(() => window.scrollTo(0, 1500)); await p.waitForTimeout(50);
  const sy0 = await p.evaluate(() => window.scrollY);
  await p.click('.subtabs a[href="#lernuebersicht"]'); await p.waitForTimeout(200);
  const sy1 = await p.evaluate(() => window.scrollY);
  await p.evaluate(() => window.scrollTo(0, 800)); await p.waitForTimeout(50);
  await p.click('.subtabs a[href="#lernuebersicht"]'); await p.waitForTimeout(150);
  const sy2 = await p.evaluate(() => window.scrollY);
  ok(sy0 > 0 && sy1 === 0 && sy2 === 0, 'Navigation: neue Seite beginnt oben, Klick auf die offene Seite scrollt nach oben ' + JSON.stringify([sy0, sy1, sy2]));

  // Leistungsnachweise: Test mit eigener Stunde in die Sequenz einfügen, Kurzkontrolle in einer Stunde, Übersicht, Löschen
  await p.evaluate(() => { const M = window.__mp; M.UI.cls = 'kl8'; M.UI.type = 'gym'; M.UI.gid.kl8 = 'a'; M.UI.date = '2026-11-02'; location.hash = 'sequenz'; }); await p.waitForTimeout(250);
  const ln0 = await p.evaluate(() => { const M = window.__mp, sc = M.schedule('kl8.a'); return { n: M.S.cls.kl8.seq.length, nextStart: (sc.rows.find(r => r.code === 'T1') || {}).start }; });
  const afterIdx = await p.evaluate(() => window.__mp.S.cls.kl8.seq.findIndex(r => r.code === 'S0'));
  await p.selectOption('#lnkind', 'test');
  const lnDef = await p.evaluate(() => [String(+document.getElementById('lndur').value / 45), document.getElementById('lnwdh').checked, document.getElementById('lnrueck').checked]);
  await p.fill('#lntopic', 'Terme'); await p.selectOption('#lnafter', String(afterIdx)); await p.click('[data-act="lnadd"]'); await p.waitForTimeout(250);
  const ln1 = await p.evaluate(i => { const M = window.__mp, C = M.S.cls.kl8, sc = M.schedule('kl8.a'), row = C.seq[i + 1];
    return { n: C.seq.length, code: row.code, hours: row.hours, title: C.ln[row.code] && C.ln[row.code].title, nextStart: (sc.rows.find(r => r.code === 'T1') || {}).start, listed: M.lnDates('kl8.a').some(x => x.code === row.code && x.date) }; }, afterIdx);
  ok(lnDef.join() === '1,false,true' && ln1.n === ln0.n + 1 && ln1.code === 'LK1' && ln1.hours === 2 && ln1.title === 'Test: Terme' && ln1.nextStart > ln0.nextStart && ln1.listed && (await p.innerText('.lncard')).includes('Test: Terme'),
    'Leistungsnachweis anlegen: Test mit Rückgabe hinter S0 eingefügt, der Plan rückt nach, Übersicht zeigt den Termin ' + JSON.stringify([lnDef, ln0, ln1]));
  await p.evaluate(() => { location.hash = 'u-kl8-' + window.__mp.unitOrderOf('kl8').indexOf('T2'); }); await p.waitForTimeout(200);
  await p.click('[data-act="chknew"][data-l="1"]'); await p.waitForTimeout(150);
  await p.selectOption('#chkkind', 'kk'); await p.fill('#chktitle', 'Terme zusammenfassen'); await p.click('[data-act="chksave"]'); await p.waitForTimeout(200);
  const chk = await p.evaluate(() => { const M = window.__mp, x = M.lnDates('kl8.a').find(y => y.inLesson); return x ? { date: x.date, kind: x.kind, title: x.title } : null; });
  await p.evaluate(d => { window.__mp.UI.date = d; location.hash = 'heute'; }, chk && chk.date); await p.waitForTimeout(200);
  const chkToday = await p.evaluate(() => [...document.querySelectorAll('.tcard .lcheck')].map(e => e.textContent.trim()).join('|'));
  ok(!!chk && chk.kind === 'Kurzkontrolle' && chkToday.includes('Kurzkontrolle') && chkToday.includes('Terme zusammenfassen'), 'Kurzkontrolle in einer Stunde: in der Übersicht mit Termin und auf der Heute-Seite ' + JSON.stringify([chk, chkToday]));
  await p.evaluate(() => { location.hash = 'u-kl8-' + window.__mp.unitOrderOf('kl8').indexOf('LK1'); }); await p.waitForTimeout(200);
  await p.click('.lnterm [data-act="confirm"]'); await p.waitForTimeout(100); await p.click('.lnterm [data-act="lnremove"]'); await p.waitForTimeout(200);
  const ln2 = await p.evaluate(() => { const C = window.__mp.S.cls.kl8; return { n: C.seq.length, ln: Object.keys(C.ln || {}).length, hash: location.hash }; });
  await p.evaluate(() => { window.__mp.S.cls.kl8.checks = []; window.__mp.touch(); });
  ok(ln2.n === ln0.n && ln2.ln === 0 && ln2.hash === '#plan', 'Leistungsnachweis löschen entfernt Einheit und Sequenzzeile ' + JSON.stringify(ln2));
  // Einheit: Stunden verlängern/kürzen und Leistungsnachweis direkt nach der Einheit anlegen
  await p.evaluate(() => { location.hash = 'u-kl8-' + window.__mp.unitOrderOf('kl8').indexOf('T2'); }); await p.waitForTimeout(200);
  const uState = () => p.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8, i = C.seq.findIndex(r => r.code === 'T2'), r = M.schedule('kl8.a').rows[i];
    return { i, h: C.seq[i].hours, end: r.end, next: C.seq[i + 1].code, n: C.seq.length, val: +document.querySelector('.uplan input[data-act="hrsset"]').value, note: !!document.querySelector('.uplan .pnote'), chk: (C.checks || []).map(x => x.code + x.n + ':' + x.dur).join() }; });
  const uh0 = await uState();
  await p.click('.uplan [data-act="hrs"][data-n="1"]'); await p.waitForTimeout(150);
  const uh1 = await uState();
  await p.click('.uplan [data-act="hrs"][data-n="-1"]'); await p.waitForTimeout(150);
  const uh2 = await uState();
  await p.click('.uplan [data-act="ulnform"]'); await p.waitForTimeout(120);
  const uTopic = await p.inputValue('#ulntopic');
  await p.click('[data-act="ulnadd"]'); await p.waitForTimeout(200);
  const uh3 = await p.evaluate(i => { const C = window.__mp.S.cls.kl8, row = C.seq[i + 1]; return { n: C.seq.length, code: row.code, custom: !!(C.ln && C.ln[row.code]), title: C.ln && C.ln[row.code] && C.ln[row.code].title, form: !!document.getElementById('ulnkind') }; }, uh0.i);
  await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(200);
  await p.click('.uplan [data-act="ulnform"]'); await p.waitForTimeout(120);
  await p.selectOption('#ulnkind', 'test'); await p.dispatchEvent('#ulnkind', 'change'); await p.waitForTimeout(80); await p.selectOption('#ulndur', '20'); await p.click('[data-act="ulnadd"]'); await p.waitForTimeout(200);
  const uh4 = await uState();
  await p.evaluate(() => { const M = window.__mp; M.S.cls.kl8.checks = []; M.touch(); });
  ok(uh0.note && uh1.h === uh0.h + 1 && uh1.val === uh1.h && uh1.end >= uh0.end && uh2.h === uh0.h && uh3.n === uh0.n + 1 && uh3.custom && /^KA\d/.test(uh3.code) && uh3.title.includes(uTopic) && !uh3.form && uh4.n === uh0.n && uh4.next === uh0.next && uh4.chk === `T2${uh0.h}:20`,
    'Einheit: Stunden ± in der Einheit, Leistungsnachweis direkt danach, kurzer Test in der letzten Stunde ' + JSON.stringify([uh0, uh1, uh2, uTopic, uh3, uh4]));
  // In der Übersicht löschen: Klassenarbeit der Vorlage verlässt die Sequenz, Kontrolle verschwindet; Rückgängig holt sie zurück
  await p.evaluate(() => { const M = window.__mp; M.S.cls.kl8.checks = [{ id: 'cdel', kind: 'kk', title: 'Weg', code: 'T2', n: 1 }]; M.touch(); location.hash = 'heute'; location.hash = 'sequenz'; }); await p.waitForTimeout(200);
  const del0 = await p.evaluate(() => { const M = window.__mp, x = M.lnDates('kl8.a').find(y => y.code === 'KA2'); return { n: M.S.cls.kl8.seq.length, row: x.row }; });
  await p.click(`.lncard [data-act="confirm"][data-v="lnx-${del0.row}"]`); await p.waitForTimeout(100);
  await p.click(`.lncard [data-act="lnremove"][data-row="${del0.row}"]`); await p.waitForTimeout(200);
  const del1 = await p.evaluate(() => { const M = window.__mp; return { n: M.S.cls.kl8.seq.length, ka2: M.lnDates('kl8.a').some(y => y.code === 'KA2'), avail: !!document.querySelector('.lncard #lnkind') }; });
  await p.click('.lncard [data-act="confirm"][data-v="lnx-cdel"]'); await p.waitForTimeout(100);
  await p.click('.lncard [data-act="lnremove"][data-id="cdel"]'); await p.waitForTimeout(200);
  const del2 = await p.evaluate(() => (window.__mp.S.cls.kl8.checks || []).length);
  await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(200);
  const del3 = await p.evaluate(() => (window.__mp.S.cls.kl8.checks || []).length);
  await p.evaluate(() => { const M = window.__mp; M.S.cls.kl8.checks = []; M.touch(); });
  ok(del1.n === del0.n - 1 && !del1.ka2 && del1.avail && del2 === 0 && del3 === 1, 'Übersicht: Klassenarbeit der Vorlage und Kontrolle löschen, Rückgängig ' + JSON.stringify([del0, del1, del2, del3]));
  // Klassenarbeits-Platzhalter: vier je Klasse mit Standardterminen aus den Ferien; Auswahlliste nur allgemein
  const kaD = await p.evaluate(() => { const M = window.__mp, C = window.PLAN_DATA.classes, out = {};
    for (const k of Object.keys(C)) { const ph = Object.values(C[k].units).filter(u => u.ka).length, old = Object.values(C[k].units).filter(u => u.lb === 'test' && !u.ka).length;
      const ds = M.kaDates(k, M.cal()); out[k] = [ph, old, ds.length, ds.every((d, i) => !i || M.cal() && d > ds[i - 1])]; }
    return { bad: Object.entries(out).filter(([, v]) => v[0] !== 4 || v[1] !== 0 || v[2] !== 4 || !v[3]).map(([k]) => k), kl8: M.kaDates('kl8', M.cal()), g12: M.kaDates('gym12gk', M.cal()) }; });
  ok(kaD.bad.length === 0 && kaD.kl8[0] < '2026-10-12' && kaD.kl8[1] > '2027-01-02' && kaD.kl8[1] < '2027-02-08' && kaD.kl8[2] < '2027-03-26' && kaD.kl8[3] > '2027-05-18' && kaD.g12[3] < '2027-03-26',
    'Vier Klassenarbeits-Platzhalter je Klasse: vor den Herbstferien, nach Weihnachten, vor Ostern, nach Pfingsten; GYM 12 vor Ostern ' + JSON.stringify(kaD));
  await p.evaluate(() => { location.hash = 'heute'; location.hash = 'sequenz'; }); await p.waitForTimeout(150);
  const addOpts = await p.evaluate(() => [...document.querySelectorAll('#addcode option')].map(o => o.value));
  const formFirst = await p.evaluate(() => { const c = document.querySelector('.lncard'), f = c.querySelector('.lnform'), l = c.querySelector('.lnlist'); return !!f && (!l || !!(f.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING)); });
  ok(!addOpts.includes('__ln') && addOpts.includes('P') && !addOpts.some(v => /KA/.test(v)) && formFirst,
    'Zeile hinzufügen: nur Puffer/Jahresabschluss und Einheiten; Leistungsnachweise nur über das Formular über der Liste ' + JSON.stringify([addOpts.slice(0, 4), formFirst]));
  // Leistungsnachweis mit Termin über das Formular anlegen; ein Rückgängig entfernt alles
  await p.evaluate(() => { location.hash = 'heute'; location.hash = 'sequenz'; }); await p.waitForTimeout(150);
  const lnT0 = await p.evaluate(() => window.__mp.S.cls.kl8.seq.length);
  await p.selectOption('#lnkind', 'ka'); await p.selectOption('#lndur', '45'); await pickDp('.dpbtn[data-t="form"]', '2026-12-08'); await p.click('[data-act="lnadd"]'); await p.waitForTimeout(250);
  const lnT1 = await p.evaluate(() => { const x = window.__mp.lnDates('kl8.a').find(y => y.code === 'KA5'); return x ? [x.date, x.pinned] : null; });
  await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(150);
  const lnT2 = await p.evaluate(() => [window.__mp.S.cls.kl8.seq.length, Object.keys(window.__mp.S.cls.kl8.ln || {}).length]);
  ok(lnT1 && lnT1[0] >= '2026-12-08' && lnT1[0] <= '2026-12-11' && lnT1[1] === '2026-12-08' && lnT2[0] === lnT0 && lnT2[1] === 0,
    'Leistungsnachweis mit Termin anlegen: fest am Datum, ein Rückgängig entfernt ihn ' + JSON.stringify([lnT1, lnT2]));
  await p.evaluate(() => { location.hash = 'einheiten'; }); await p.waitForTimeout(150);
  const unitsNoLn = await p.evaluate(() => ({ ln: [...document.querySelectorAll('.ucard .chip b')].some(b => /^KA\d|^LK\d/.test(b.textContent)), head: [...document.querySelectorAll('.lbh')].some(h => /Leistungsnachweis|Klassenarbeit/.test(h.textContent)) }));
  ok(!unitsNoLn.ln && !unitsNoLn.head, 'Einheitenübersicht ohne Leistungsnachweise ' + JSON.stringify(unitsNoLn));
  // Jahresplan = Sequenz: alte Adresse #sequenz öffnet die Liste, Navigation ohne „Sequenz“
  await p.evaluate(() => { location.hash = 'heute'; location.hash = 'sequenz'; }); await p.waitForTimeout(150);
  const pjAlias = await p.evaluate(() => ({ hash: location.hash, list: !!document.querySelector('table.seq'), nav: [...document.querySelectorAll('#nav a')].map(a => a.getAttribute('href')).join(), cur: (document.querySelector('#nav a[aria-current="page"]') || {}).textContent }));
  ok(pjAlias.hash === '#plan' && pjAlias.list && !pjAlias.nav.includes('sequenz') && pjAlias.cur === 'Jahr', 'Alte Adresse #sequenz öffnet den Jahresplan als Liste, Navigation ohne Sequenz ' + JSON.stringify(pjAlias));
  // Wochenansicht: Einheit anklicken öffnet die Bearbeiten-Leiste; +1 Std. mit Vorschau, Verschieben nur im Strang
  await p.click('[data-act="planview"][data-v="weeks"]'); await p.waitForTimeout(150);
  const pjT2 = await p.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8, r = C.seq.find(x => x.code === 'T2'); return { id: r.id, hours: r.hours, idx: C.seq.indexOf(r) }; });
  await p.click(`.pu[data-row="${pjT2.id}"]`); await p.waitForTimeout(150);
  const pjEd = await p.evaluate(() => { const e = document.querySelector('tr.pedit .pcard'); return e ? { txt: e.innerText, prev: !!e.querySelector('.pnote'), sel: document.querySelectorAll('.pu.sel').length } : null; });
  await p.click('tr.pedit [data-act="hrs"][data-n="1"]'); await p.waitForTimeout(150);
  const pjH = await p.evaluate(id => window.__mp.S.cls.kl8.seq.find(x => x.id === id).hours, pjT2.id);
  await p.click('tr.pedit [data-act="hrs"][data-n="-1"]'); await p.waitForTimeout(150);
  await p.click(`tr.pedit [data-act="pmv"][data-n="1"]`); await p.waitForTimeout(150);
  const pjMv = await p.evaluate(id => { const C = window.__mp.S.cls.kl8; return C.seq.findIndex(x => x.id === id); }, pjT2.id);
  await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(150);
  const pjMv2 = await p.evaluate(id => window.__mp.S.cls.kl8.seq.findIndex(x => x.id === id), pjT2.id);
  ok(pjEd && pjEd.txt.includes('T2') && pjEd.prev && pjEd.sel >= 1 && pjH === pjT2.hours + 1 && pjMv > pjT2.idx && pjMv2 === pjT2.idx,
    'Wochenansicht: Bearbeiten-Leiste mit Vorschau, +1 Std., im Strang verschieben, rückgängig ' + JSON.stringify([pjEd && pjEd.txt.slice(0, 120), pjH, pjT2, pjMv, pjMv2]));
  // Leistungsnachweis in einer Woche anlegen: Tag = erste Mathestunde der Woche vorausgewählt
  const pjWk = '2026-12-07';
  await p.click(`[data-act="plnform"][data-wk="${pjWk}"]`); await p.waitForTimeout(150);
  const pjDay = await p.evaluate(wk => [(document.querySelector('input[name="plnday"]:checked') || {}).value, window.__mp.firstMathDay('kl8.a', wk)], pjWk);
  await p.selectOption('#plnkind', 'test'); await p.selectOption('#plndur', '45'); await p.fill('#plntopic', 'Wochentest'); await p.click('[data-act="plnadd"]'); await p.waitForTimeout(250);
  const pjLn = await p.evaluate(() => { const x = window.__mp.lnDates('kl8.a').find(y => /Wochentest/.test(y.title)); return x ? [x.date, x.pinned, x.code, !!document.querySelector(`.pln[data-drag="ln"][data-row="${x.row}"]`)] : null; });
  await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(150);
  ok(pjDay[0] && pjDay[0] === pjDay[1] && pjLn && pjLn[0] === pjDay[1] && pjLn[1] === pjDay[1] && pjLn[3] && !(await p.evaluate(() => Object.keys(window.__mp.S.cls.kl8.ln || {}).length)),
    'Leistungsnachweis in KW anlegen: fester Termin am ersten Mathetag, als eigener Eintrag im Plan, rückgängig ' + JSON.stringify([pjDay, pjLn]));
  // Leistungsnachweis und Kontrolle in eine andere Woche ziehen: Termin = erste Mathestunde dieser Woche; Kontrollen als eigene Zeile
  const pjDrop = await p.evaluate(wk => { const M = window.__mp, C = M.S.cls.kl8, G = C.groups[0], keepPin = JSON.stringify(G.pin || {}), keepSeq = JSON.stringify(C.seq);
    const ka = M.lnDates('kl8.a').find(x => x.code === 'KA1');
    M.dropOnWeek('kl8.a', { t: 'ln', row: ka.row }, wk); const a = M.lnDates('kl8.a').find(x => x.code === 'KA1');
    C.checks = [{ id: 'pjc', kind: 'kk', title: 'Ziehtest', code: 'T2', n: 1, dur: 20 }]; M.touch();
    M.dropOnWeek('kl8.a', { t: 'chk', id: 'pjc' }, wk); const c = M.lnDates('kl8.a').find(x => x.id === 'pjc');
    return { first: M.firstMathDay('kl8.a', wk), ka: a.date, kaPin: a.pinned, chk: c.date, chkPin: c.pinned, keepPin, keepSeq }; }, '2027-03-15');
  await p.waitForTimeout(150);
  const pjChkUi = await p.evaluate(() => !!document.querySelector('.pln.chk[data-chk="pjc"][draggable="true"]'));
  await p.evaluate(d => { const M = window.__mp, C = M.S.cls.kl8; C.groups[0].pin = JSON.parse(d.keepPin); C.seq = JSON.parse(d.keepSeq); C.checks = []; M.touch(); M.UI.planSel = null; }, pjDrop);
  ok(pjDrop.first && pjDrop.ka === pjDrop.first && pjDrop.kaPin === pjDrop.first && pjDrop.chk === pjDrop.first && pjDrop.chkPin === pjDrop.first && pjChkUi,
    'Ziehen in eine Woche: Klassenarbeit und Kontrolle am ersten Mathetag, Kontrolle als eigene Zeile ' + JSON.stringify([pjDrop.first, pjDrop.ka, pjDrop.chk, pjChkUi]));
  // Ziehen per Maus (HTML-Drag-and-drop) auf eine Woche
  await p.evaluate(() => { location.hash = 'heute'; location.hash = 'plan'; }); await p.waitForTimeout(200);
  const pjKa = await p.evaluate(() => window.__mp.lnDates('kl8.a').find(x => !x.inLesson && x.date && x.date > '2027-01-01'));
  const pjTarget = await p.evaluate(d => { const M = window.__mp, d0 = new Date(Date.parse(d)); let m = new Date(Date.parse(d) - ((d0.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10); for (let i = 0; i < 12; i++) { m = new Date(Date.parse(m) + 7 * 864e5).toISOString().slice(0, 10); if (i >= 3 && M.firstMathDay('kl8.a', m)) return m; } return null; }, pjKa.date);
  await p.dragAndDrop(`.pln[data-drag="ln"][data-row="${pjKa.row}"]`, `tr[data-wk="${pjTarget}"]`, { targetPosition: { x: 20, y: 10 } }); await p.waitForTimeout(250);
  const pjKa2 = await p.evaluate(([wk, c]) => [window.__mp.lnDates('kl8.a').find(x => x.code === c).date, window.__mp.firstMathDay('kl8.a', wk)], [pjTarget, pjKa.code]);
  await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(150);
  const pjKa3 = await p.evaluate(c => window.__mp.lnDates('kl8.a').find(x => x.code === c).date, pjKa.code);
  ok(pjKa2[0] === pjKa2[1] && pjKa3 === pjKa.date, 'Klassenarbeit per Maus in eine andere Woche gezogen, rückgängig ' + JSON.stringify([pjKa.date, pjKa2, pjKa3]));
  // Wechsel zu „in Strängen“: Dialog ordnet Lernbereiche und Wochenstunden zu (Klassen aus dem Lehrplan haben alles in Strang A)
  await p.evaluate(() => { location.hash = 'heute'; location.hash = 'plan'; }); await p.waitForTimeout(150);
  await p.click('[data-act="mode"][data-v="Stränge"]'); await p.waitForTimeout(150);
  const sdUi = await p.evaluate(() => ({ dlg: !!document.querySelector('#overlay .sdlg'), mode: window.__mp.S.cls.kl8.mode, lbs: document.querySelectorAll('#overlay [data-act="sdlb"]').length }));
  await p.click('#overlay [data-act="sdclose"]'); await p.waitForTimeout(100);
  const sdClosed = await p.evaluate(() => ({ dlg: !!document.querySelector('#overlay .sdlg'), mode: window.__mp.S.cls.kl8.mode }));
  ok(sdUi.dlg && sdUi.mode === 'nacheinander' && sdUi.lbs > 1 && !sdClosed.dlg && sdClosed.mode === 'nacheinander', 'In Strängen: erst Dialog zum Zuordnen, Abbrechen ändert nichts ' + JSON.stringify([sdUi, sdClosed]));
  const sd9 = await p.evaluate(() => { const M = window.__mp; M.strandDlgOpen('gym9'); const d = M.UI.strandDlg, lb = Object.values(d.lb), tt = Object.values(d.tt);
    M.strandDlgApply(); const sc = M.schedule('gym9.a');
    return { lbA: lb.includes('A'), lbB: lb.includes('B'), ttA: tt.includes('A'), ttB: tt.includes('B'), mode: M.S.cls.gym9.mode, cap: [sc.cap.A, sc.cap.B], planned: [sc.planned.A, sc.planned.B] }; });
  await p.waitForTimeout(100); await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(150);
  const sd9b = await p.evaluate(() => [window.__mp.S.cls.gym9.mode, JSON.stringify(window.__mp.S.cls.gym9.groups[0].tt).includes('"B"')]);
  ok(sd9.lbA && sd9.lbB && sd9.ttA && sd9.ttB && sd9.mode === 'Stränge' && sd9.cap.every(x => x > 0) && sd9.planned.every(x => x > 0) && sd9b[0] === 'nacheinander' && !sd9b[1],
    'GYM 9 in Strängen: Lernbereiche und Wochenstunden auf A und B verteilt, beide Stränge haben Stunden, rückgängig ' + JSON.stringify([sd9, sd9b]));
  // Dialog „in Strängen“: Lernbereich auf FIL nur mit FIL-Stunde im Stundenplan
  const sdFil = await p.evaluate(() => { const M = window.__mp; M.strandDlgOpen('gym9'); const d = M.UI.strandDlg, wb = Object.keys(d.lb).pop();
    d.lb[wb] = 'SOL';
    const before = M.S.cls.gym9.mode; M.strandDlgApply(); const blocked = !!M.UI.strandDlg && M.S.cls.gym9.mode === before;
    const key = Object.keys(d.tt)[0]; d.tt[key] = 'SOL'; M.strandDlgApply();
    const C = M.S.cls.gym9, sc = M.schedule('gym9.a'), rows = C.seq.filter(r => r.strand === 'SOL');
    return { blocked, mode: C.mode, solRows: rows.length, solTT: JSON.stringify(C.groups[0].tt).includes('"SOL"'), pSol: sc.planned.SOL, cap: sc.cap.SOL }; });
  await p.waitForTimeout(100); await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(150);
  const sdFil2 = await p.evaluate(() => [window.__mp.S.cls.gym9.mode, window.__mp.S.cls.gym9.seq.some(r => r.strand === 'SOL')]);
  ok(sdFil.blocked && sdFil.mode === 'Stränge' && sdFil.solRows > 0 && sdFil.solTT && sdFil.pSol > 0 && sdFil.cap > 0 && sdFil2[0] === 'nacheinander' && !sdFil2[1],
    'Dialog in Strängen: Lernbereich auf FIL erst mit FIL-Stunde speicherbar, dann in den FIL-Stunden geplant, rückgängig ' + JSON.stringify([sdFil, sdFil2]));
  // Einheiten auf FIL-Stunden (Kl. 7–9): eigene Spur, auch im Modus „nacheinander“
  const fil0 = await p.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8, r = C.seq.find(x => x.code === 'Z4'), sc0 = M.schedule('kl8.a');
    window.__filKeep = JSON.stringify(C.seq); const pA = sc0.planned.A; r.strand = 'SOL'; M.touch();
    const sc = M.schedule('kl8.a'), row = sc.rows.find(x => x.id === r.id);
    return { id: r.id, track: row.track, allSol: row.slots.length > 0 && row.slots.every(s => s.track === 'SOL'), pSol: sc.planned.SOL, hours: row.hours, pA: [pA, sc.planned.A], first: row.slots[0] && row.slots[0].date }; });
  await p.evaluate(() => { location.hash = 'heute'; location.hash = 'plan'; }); await p.waitForTimeout(200);
  const filUi = await p.evaluate(id => ({ inFil: !!document.querySelector(`td.fil .pu[data-row="${id}"]`), cap: [...document.querySelectorAll('.cap')].some(c => /mit Einheiten/.test(c.textContent)) }), fil0.id);
  await p.evaluate(d => { window.__mp.UI.date = d; location.hash = 'heute'; }, fil0.first); await p.waitForTimeout(200);
  const filToday = await p.evaluate(() => [...document.querySelectorAll('.tcard .slot')].some(e => /Z4/.test(e.textContent) && /FIL-Stunde/.test(e.textContent)));
  await p.evaluate(() => { const M = window.__mp; M.S.cls.kl8.seq = JSON.parse(window.__filKeep); M.UI.date = '2026-11-02'; M.touch(); location.hash = 'heute'; location.hash = 'sequenz'; }); await p.waitForTimeout(200);
  const filOpt = await p.evaluate(() => [...document.querySelectorAll('table.seq select[data-act="strand"]')].some(s => !s.disabled && [...s.options].some(o => o.value === 'SOL')));
  ok(fil0.track === 'SOL' && fil0.allSol && fil0.pSol === fil0.hours && fil0.pA[1] === fil0.pA[0] - fil0.hours && filUi.inFil && filUi.cap && filToday && filOpt,
    'Einheit auf FIL-Stunden: liegt nur in FIL-Stunden, im Jahresplan in der FIL-Spalte, auf der Heute-Seite als FIL-Stunde, FIL in der Strangauswahl ' + JSON.stringify([fil0, filUi, filToday, filOpt]));
  // Test / Leistungskontrolle: 20, 30 oder 45 min; kurze Tests laufen in einer Stunde mit (keine eigene Sequenzzeile)
  await p.evaluate(() => { location.hash = 'heute'; location.hash = 'sequenz'; }); await p.waitForTimeout(150);
  await p.selectOption('#lnkind', 'test');
  const tOpts = await p.evaluate(() => [...document.querySelectorAll('#lndur option')].map(o => o.value).join(','));
  const kaOpts = await p.evaluate(() => { const k = document.getElementById('lnkind'); k.value = 'ka'; k.dispatchEvent(new Event('change', { bubbles: true })); const r = [...document.querySelectorAll('#lndur option')].map(o => o.value).join(','); k.value = 'test'; k.dispatchEvent(new Event('change', { bubbles: true })); return r; });
  await p.selectOption('#lndur', '20');
  const offWdh = await p.evaluate(() => document.getElementById('lnwdh').disabled && document.getElementById('lnrueck').disabled);
  const tn0 = await p.evaluate(() => window.__mp.S.cls.kl8.seq.length);
  await p.fill('#lntopic', 'Terme'); await pickDp('.dpbtn[data-t="form"]', '2026-12-08'); await p.click('[data-act="lnadd"]'); await p.waitForTimeout(250);
  const tShort = await p.evaluate(() => { const M = window.__mp, x = M.lnDates('kl8.a').find(y => y.inLesson && y.kind === 'Test'); return { seq: M.S.cls.kl8.seq.length, x: x ? [x.date, x.dur, x.title] : null }; });
  await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(150);
  const tAfter = await p.evaluate(() => (window.__mp.S.cls.kl8.checks || []).length);
  ok(tOpts === '20,30,45' && kaOpts === '45,90' && offWdh && tShort.seq === tn0 && tShort.x && tShort.x[0] >= '2026-12-08' && tShort.x[1] === 20 && tAfter === 0,
    'Test / Leistungskontrolle: 20/30/45 min, kurzer Test in einer Stunde ohne eigene Sequenzzeile, rückgängig ' + JSON.stringify([tOpts, kaOpts, offWdh, tn0, tShort, tAfter]));
  // Leistungsnachweise mit Termin gehören zu keinem Strang: KA2 (bisher Strang B) an einem Tag mit nur Strang A
  const nost = await p.evaluate(() => { const M = window.__mp, C = M.S.cls.kl6, g = 'kl6.a', row = C.seq.find(x => x.code === 'KA2');
    const keep = JSON.stringify(C.groups[0].pin), keepSeq = JSON.stringify(C.seq), keepTT = JSON.stringify(C.groups[0].tt);
    C.groups[0].tt = [{ id: 'ns', frm: M.cal().start, lessons: [{ day: 1, period: 3, track: 'A' }, { day: 3, period: 2, track: 'B' }, { day: 4, period: 4, track: 'A' }, { day: 5, period: 1, track: 'B' }] }]; M.touch();
    M.setLnDate(g, row.id, '2027-01-11');
    const sc = M.schedule(g), r = sc.rows.find(x => x.id === row.id), main = r.slots[M.lnDates(g).find(x => x.row === row.id) ? 1 : 1];
    const gaps = tr => sc.slots.filter(s => s.track === tr && !s.cancelled && s.date < '2027-06-01' && !s.lesson).length;
    const res = { strand: row.strand, arbeit: main.date + '/' + main.track, gapsA: gaps('A'), gapsB: gaps('B') };
    C.groups[0].pin = JSON.parse(keep); C.seq = JSON.parse(keepSeq); C.groups[0].tt = JSON.parse(keepTT); M.touch();
    return res; });
  await p.evaluate(() => { const M = window.__mp; M.UI.cls = 'kl6'; M.UI.type = 'gym'; location.hash = 'heute'; location.hash = 'sequenz'; }); await p.waitForTimeout(200);
  const nostUi = await p.evaluate(() => [...document.querySelectorAll('table.seq tbody tr')].filter(tr => tr.querySelector('.chip') && /KA\d/.test(tr.querySelector('.chip').textContent)).map(tr => !tr.querySelector('select[data-act="strand"]')));
  await p.evaluate(() => { location.hash = 'heute'; }); await p.waitForTimeout(150);
  ok(nost.strand === 'B' && nost.arbeit === '2027-01-11/A' && nost.gapsA === 0 && nost.gapsB === 0 && nostUi.length === 4 && nostUi.every(Boolean),
    'Leistungsnachweis ohne Strang: KA2 liegt am Termin in einer Stunde von Strang A, beide Stränge ohne Lücken, Sequenz zeigt keinen Strang ' + JSON.stringify([nost, nostUi]));
  // Jahresplan scrollt nicht quer (Wochen und Liste, GYM 6 mit zwei Strängen und GYM 8, breit bis Handy)
  const hscroll = [], vpPlan = p.viewportSize(), uiPlan = await p.evaluate(() => [window.__mp.UI.cls, window.__mp.UI.type, window.__mp.UI.planView]);
  for (const w of [1280, 1024, 800, 390]) {
    await p.setViewportSize({ width: w, height: 900 });
    for (const c of ['kl6', 'kl8']) for (const v of ['timeline', 'week', 'blocks', 'weeks', 'list']) {
      await p.evaluate(([c, v]) => { const M = window.__mp; M.UI.cls = c; M.UI.type = 'gym'; M.UI.planView = v; location.hash = 'plan'; window.dispatchEvent(new HashChangeEvent('hashchange')); }, [c, v]); await p.waitForTimeout(120);
      const bad = await p.evaluate(() => [document.documentElement, ...document.querySelectorAll('main .tscroll')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => (e.className || 'html') + ' ' + e.scrollWidth + '/' + e.clientWidth));
      if (bad.length) hscroll.push([w, c, v, bad]);
    }
  }
  await p.setViewportSize(vpPlan);
  await p.evaluate(u => { const M = window.__mp; M.UI.cls = u[0]; M.UI.type = u[1]; M.UI.planView = u[2]; location.hash = 'heute'; }, uiPlan); await p.waitForTimeout(150);
  ok(!hscroll.length, 'Jahresplan scrollt nicht quer (1280 bis 390 px) ' + JSON.stringify(hscroll));
  // Baukasten: Stapel je Strang mit Ferien, Bausteine verschieben, aus der Kiste einfügen, Kontrolle anstecken, alles leeren
  const bxUi = await p.evaluate(() => [window.__mp.UI.cls, window.__mp.UI.type, window.__mp.UI.planView]);
  await p.evaluate(() => { const M = window.__mp; M.UI.cls = 'kl6'; M.UI.type = 'gym'; M.UI.planView = 'blocks'; M.UI.bxSel = null; location.hash = 'heute'; location.hash = 'plan'; }); await p.waitForTimeout(250);
  const bxKeep = await p.evaluate(() => JSON.stringify({ seq: window.__mp.S.cls.kl6.seq, checks: window.__mp.S.cls.kl6.checks, groups: window.__mp.S.cls.kl6.groups }));
  const bx0 = await p.evaluate(() => ({ stacks: [...document.querySelectorAll('.bxstack')].map(e => e.dataset.tr).join(), hol: [...document.querySelectorAll('.bxstack[data-tr="A"] .bxhol b')].map(e => e.textContent),
    ka: document.querySelectorAll('.bxlist .bx.ln').length, used: document.querySelectorAll('.bxpal .bx.used').length, seg: document.querySelector('[data-act="planview"][data-v="blocks"]').getAttribute('aria-selected') }));
  ok(bx0.stacks === 'A,B' && bx0.hol.includes('Herbstferien') && bx0.ka >= 4 && bx0.used > 10 && bx0.seg === 'true',
    'Baukasten: ein Stapel je Strang, Ferien als Streifen, Klassenarbeiten als eigene Bausteine, eingeplante Einheiten in der Kiste blass ' + JSON.stringify(bx0));
  // Einheit ans Ende des anderen Strangs legen und zurück per Rückgängig
  const bxA4 = await p.evaluate(() => window.__mp.S.cls.kl6.seq.find(r => r.code === 'A4').id);
  await p.evaluate(id => { const M = window.__mp, st = M.bxStack('kl6.a', 'B').filter(x => x.t === 'row'); M.bxPlace('kl6.a', { t: 'row', row: id }, 'B', st[st.length - 1].r.id); }, bxA4); await p.waitForTimeout(250);
  const bxMv = await p.evaluate(id => { const M = window.__mp, r = M.S.cls.kl6.seq.find(x => x.id === id), st = M.bxStack('kl6.a', 'B').filter(x => x.t === 'row'); return [r.strand, st[st.length - 1].r.code]; }, bxA4);
  await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(150);
  const bxMv2 = await p.evaluate(id => window.__mp.S.cls.kl6.seq.find(x => x.id === id).strand, bxA4);
  ok(bxMv[0] === 'B' && bxMv[1] === 'A4' && bxMv2 === 'A', 'Baukasten: Baustein ans Ende des anderen Strangs, rückgängig ' + JSON.stringify([bxMv, bxMv2]));
  // In die Kiste ziehen nimmt die Einheit heraus; „+“ hinter dem gewählten Baustein fügt sie wieder ein
  await p.dragAndDrop(`.bxlist .bx[data-row="${bxA4}"] >> nth=0`, '.bxpal', { targetPosition: { x: 40, y: 40 } }); await p.waitForTimeout(250);
  const bxOut = await p.evaluate(() => !window.__mp.S.cls.kl6.seq.some(r => r.code === 'A4') && !!document.querySelector('.bxpal .bx[data-code="A4"]:not(.used)'));
  const bxA3 = await p.evaluate(() => window.__mp.S.cls.kl6.seq.find(r => r.code === 'A3').id);
  await p.click(`.bxlist .bx[data-row="${bxA3}"] >> nth=0 >> .bxmain`); await p.waitForTimeout(150);
  await p.click('.bxpal [data-act="bxadd"][data-code="A4"]'); await p.waitForTimeout(250);
  const bxIn = await p.evaluate(id => { const s = window.__mp.S.cls.kl6.seq, i = s.findIndex(r => r.id === id); return [s[i + 1] && s[i + 1].code, s[i + 1] && s[i + 1].hours, window.__mp.UI.bxSel === (s[i + 1] || {}).id]; }, bxA3);
  ok(bxOut && bxIn[0] === 'A4' && bxIn[1] === 8 && bxIn[2], 'Baukasten: in die Kiste ziehen nimmt heraus, „+“ fügt hinter dem gewählten Baustein ein ' + JSON.stringify([bxOut, bxIn]));
  // Kurzkontrolle aus der Kiste hinter A4: eigener Baustein, steckt in der letzten Stunde von A4; Klassenarbeit vor A5 ziehen
  await p.click('.bxpal [data-act="bxadd"][data-chk="kk"]'); await p.waitForTimeout(250);
  const bxChk = await p.evaluate(() => { const x = (window.__mp.S.cls.kl6.checks || []).slice(-1)[0]; return x ? [x.kind, x.dur, x.code, x.n, !!document.querySelector(`.bxlist .bx.chk[data-id="${x.id}"]`)] : null; });
  const bxA5 = await p.evaluate(() => window.__mp.S.cls.kl6.seq.find(r => r.code === 'A5').id);
  await p.evaluate(() => { const d = document.querySelector('details.bxgrp[data-g="test"]'); d.open = true; }); await p.waitForTimeout(100);
  await p.dragAndDrop('.bxpal .bx[data-ln="ka"]', `.bxlist .bx[data-row="${bxA5}"] >> nth=0`, { targetPosition: { x: 150, y: 4 } }); await p.waitForTimeout(250);
  const bxKa = await p.evaluate(id => { const M = window.__mp, s = M.S.cls.kl6.seq, i = s.findIndex(r => r.id === id); return [s[i - 1].code, ((M.S.cls.kl6.ln || {})[s[i - 1].code] || {}).lb]; }, bxA5);
  ok(bxChk && bxChk[0] === 'kk' && bxChk[1] === 20 && bxChk[2] === 'A4' && bxChk[3] === 8 && bxChk[4] && /^KA\d/.test(bxKa[0]) && bxKa[1] === 'test',
    'Baukasten: Kurzkontrolle und Klassenarbeit aus der Kiste als eigene Bausteine ' + JSON.stringify([bxChk, bxKa]));
  // Alles leeren (mit Nachfrage) und rückgängig
  await p.click('[data-act="confirm"][data-v="bxclear-kl6"]'); await p.waitForTimeout(100);
  await p.click('[data-act="bxclear"]'); await p.waitForTimeout(250);
  const bxEmpty = await p.evaluate(() => { const C = window.__mp.S.cls.kl6; return [C.seq.length, C.checks.length, Object.keys(C.groups[0].pin || {}).length, document.querySelectorAll('.bxlist .bx').length, document.querySelectorAll('.bxpal .bx.used').length, document.querySelectorAll('.bxend').length]; });
  await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(200);
  const bxBack = await p.evaluate(() => window.__mp.S.cls.kl6.seq.length);
  ok(bxEmpty.slice(0, 5).every(n => n === 0) && bxEmpty[5] === 2 && bxBack > 40, 'Baukasten: Alles leeren legt alle Bausteine zurück in die Kiste, rückgängig ' + JSON.stringify([bxEmpty, bxBack]));
  // Seitenleiste „Passt das Jahr?“: Stunden je Strang, Lehrplan je Lernbereich, Leistungsnachweise mit Termin
  const bxSd = await p.evaluate(() => { const e = document.querySelector('details.bxside'); if (!e) return null; e.open = true;
    return { bal: [...e.querySelectorAll('.bxbal b')].map(b => b.textContent).join(), lbs: e.querySelectorAll('.bxlbs li').length, full: e.querySelectorAll('.bxlbs .bxok').length,
      lns: e.querySelectorAll('.bxlns .bxlnk').length, short: (e.querySelector('.bxshort') || {}).textContent }; });
  ok(bxSd && bxSd.bal === 'Strang A,Strang B' && bxSd.lbs >= 5 && bxSd.full >= 5 && bxSd.lns >= 4 && /A: .*B: /.test(bxSd.short),
    'Baukasten: Seitenleiste mit Stunden je Strang, Lehrplan und Leistungsnachweisen ' + JSON.stringify(bxSd));
  // Vorgabe der Fachschaft in „Passt das Jahr?“: erfüllt / nicht erfüllt, Kurzfassung nennt das Fehlende
  const reqUi = await p.evaluate(async () => { const M = window.__mp, keep = JSON.stringify(M.S.settings.lnReq || null), n = M.lnCount('kl6.a').ka || 0;
    M.setLnReq('gym-6', 'ka', n); const a = [...document.querySelectorAll('.bxreq li')].map(li => li.textContent.trim());
    M.setLnReq('gym-6', 'ka', n + 1); const b = [...document.querySelectorAll('.bxreq .bxwarn')].length, sh = document.querySelector('.bxshort').textContent;
    M.S.settings.lnReq = JSON.parse(keep) || undefined; M.commit(null, { settings: true }); return { n, a, b, sh }; });
  ok(reqUi.n >= 4 && reqUi.a.length === 1 && reqUi.a[0].includes(reqUi.n + ' / ' + reqUi.n) && reqUi.b === 1 && reqUi.sh.includes('KA ' + reqUi.n + '/' + (reqUi.n + 1)),
    'Baukasten: Vorgabe der Fachschaft in der Seitenleiste ' + JSON.stringify(reqUi));
  // Eigene Einheit: in der Kiste anlegen, liegt hinter dem gewählten Baustein, Einheitenseite zum Bearbeiten, Löschen
  const bxA2 = await p.evaluate(() => window.__mp.S.cls.kl6.seq.find(r => r.code === 'A2').id);
  await p.click(`.bxlist .bx[data-row="${bxA2}"] >> nth=0 >> .bxmain`); await p.waitForTimeout(150);
  await p.click('[data-act="bxnewopen"]'); await p.waitForTimeout(150);
  await p.fill('#bxntitle', 'Knobelaufgaben'); await p.selectOption('#bxnlb', 'LB2'); await p.fill('#bxnhrs', '3');
  await p.click('[data-act="bxnew"]'); await p.waitForTimeout(250);
  const own = await p.evaluate(id => { const M = window.__mp, C = M.S.cls.kl6, s = C.seq, i = s.findIndex(r => r.id === id), u = (C.ln || {}).E1;
    return { next: s[i + 1] && s[i + 1].code, hrs: s[i + 1] && s[i + 1].hours, lb: u && u.lb, title: u && u.title, blk: !!document.querySelector(`.bxlist .bx[data-row="${(s[i + 1] || {}).id}"]`), idx: M.unitOrderOf('kl6').indexOf('E1') }; }, bxA2);
  await p.evaluate(i => { location.hash = 'u-kl6-' + i; }, own.idx); await p.waitForTimeout(200);
  const ownPage = await p.evaluate(() => ({ h: (document.querySelector('.uhead h1') || {}).textContent, card: !!document.querySelector('.lnedit select[data-f="lb"]') }));
  await p.click('[data-act="confirm"][data-v="udel-E1"]'); await p.waitForTimeout(100);
  await p.click('[data-act="unitdel"][data-code="E1"]'); await p.waitForTimeout(200);
  const ownDel = await p.evaluate(() => [!!(window.__mp.S.cls.kl6.ln || {}).E1, window.__mp.S.cls.kl6.seq.some(r => r.code === 'E1'), location.hash]);
  ok(own.next === 'E1' && own.hrs === 3 && own.lb === 'LB2' && own.title === 'Knobelaufgaben' && own.blk && ownPage.h === 'Knobelaufgaben' && ownPage.card && !ownDel[0] && !ownDel[1] && ownDel[2] === '#einheiten',
    'Eigene Einheit: in der Kiste anlegen, hinter dem gewählten Baustein eingeplant, auf der Einheitenseite bearbeiten und löschen ' + JSON.stringify([own, ownPage, ownDel]));
  await p.evaluate(() => { location.hash = 'plan'; }); await p.waitForTimeout(150);
  await p.evaluate(([d, u]) => { const M = window.__mp, C = M.S.cls.kl6, o = JSON.parse(d); C.seq = o.seq; C.checks = o.checks; C.groups = o.groups; Object.keys(C.ln || {}).forEach(c => { if (!C.seq.some(r => r.code === c)) delete C.ln[c]; }); M.UI.bxSel = null; M.commit('kl6'); M.UI.cls = u[0]; M.UI.type = u[1]; M.UI.planView = u[2]; location.hash = 'heute'; }, [bxKeep, bxUi]); await p.waitForTimeout(150);
  // Sequenz: Leistungsnachweise ohne Strangauswahl (GYM 6 mit zwei Strängen und weitere Klassen)
  const uiKeep = await p.evaluate(() => [window.__mp.UI.cls, window.__mp.UI.type]);
  const strandUi = [];
  for (const k of ['kl6', 'kl8', 'gym9', 'os8rs']) {
    await p.evaluate(k => { const M = window.__mp; M.UI.cls = k; M.UI.type = window.PLAN_DATA.classes[k].type; location.hash = 'heute'; location.hash = 'sequenz'; }, k); await p.waitForTimeout(150);
    strandUi.push(await p.evaluate(() => [...document.querySelectorAll('table.seq tbody tr')].filter(tr => tr.querySelector('.chip') && /^(KA|KL|LK|PR|PJ)\d/.test(tr.querySelector('.chip').textContent.trim())).some(tr => tr.querySelector('select[data-act="strand"]'))));
  }
  await p.evaluate(([c, t]) => { const M = window.__mp; M.UI.cls = c; M.UI.type = t; location.hash = 'heute'; }, uiKeep); await p.waitForTimeout(150);
  ok(strandUi.every(x => !x), 'Leistungsnachweise ohne Strangauswahl in der Sequenz ' + JSON.stringify(strandUi));
  // Heute: Kalender statt Datumsfeld; Tag wählen springt dorthin, bei „Alle meine Klassen“ gelten alle Klassen
  const dKeep = await p.evaluate(() => [window.__mp.UI.date, window.__mp.UI.todayAll]);
  await p.evaluate(() => { const M = window.__mp; M.UI.todayAll = false; location.hash = 'heute'; window.dispatchEvent(new HashChangeEvent('hashchange')); }); await p.waitForTimeout(150);
  const noNative = await p.evaluate(() => !document.getElementById('pickdate') && !!document.querySelector('.datebar .dpbtn[data-t="today"]'));
  await pickDp('.datebar .dpbtn[data-t="today"]', '2026-12-01');
  const dToday = await p.evaluate(() => [window.__mp.UI.date, document.querySelector('.datebar .dname').textContent]);
  // Blättern springt von Mathetag zu Mathetag der gewählten Klasse; „Heute“ zeigt heute oder die nächste Mathestunde
  const mathNav = await p.evaluate(async () => {
    const M = window.__mp, g = M.curG(), days = [...new Set(M.schedule(g).slots.map(s => s.date))];
    const wait = () => new Promise(r => setTimeout(r, 80)), out = [];
    M.UI.date = '2026-11-21'; M.UI.dateAuto = null; window.dispatchEvent(new HashChangeEvent('hashchange')); await wait();
    const pos = () => ['Vorherige', 'Nächste'].map(l => { const r = document.querySelector(`.datebar [data-act="day"][aria-label="${l} Mathestunde"]`).getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top); }).join('|');
    const pos0 = pos();
    document.querySelector('.datebar [data-act="day"][aria-label="Nächste Mathestunde"]').click(); await wait();
    out.push(M.UI.date === days.find(x => x > '2026-11-21'));
    for (let i = 0; i < 3; i++) { document.querySelector('.datebar [data-act="day"][aria-label="Nächste Mathestunde"]').click(); await wait(); out.push(pos() === pos0); }
    for (let i = 0; i < 3; i++) { document.querySelector('.datebar [data-act="day"][aria-label="Vorherige Mathestunde"]').click(); await wait(); }
    document.querySelector('.datebar [data-act="day"][aria-label="Vorherige Mathestunde"]').click(); await wait();
    out.push(M.UI.date === [...days].reverse().find(x => x < '2026-11-21'));
    const btn = document.querySelector('.datebar [data-act="today"]'); if (btn) { btn.click(); await wait(); }
    const t = M.todayIso(), exp = days.find(x => x >= t) || t;
    out.push(M.UI.date === exp, !document.querySelector('.datebar [data-act="today"]'));
    return out;
  });
  ok(mathNav.every(Boolean), 'Heute: Pfeile blättern zwischen Mathestunden und bleiben an ihrer Stelle, „Heute“ zeigt heute oder die nächste Mathestunde ' + JSON.stringify(mathNav));
  await p.evaluate(() => { window.__mp.UI.todayAll = true; window.dispatchEvent(new HashChangeEvent('hashchange')); }); await p.waitForTimeout(150);
  await p.click('.datebar .dpbtn[data-t="today"]'); await p.waitForTimeout(100);
  const dAll = await p.evaluate(() => document.querySelector('#dpop .dpl').textContent.includes('alle meine Klassen') && document.querySelectorAll('#dpop .dpc.math').length > 0);
  await p.keyboard.press('Escape'); await p.waitForTimeout(80);
  await p.evaluate(k => { const M = window.__mp; M.UI.date = k[0]; M.UI.todayAll = k[1]; window.dispatchEvent(new HashChangeEvent('hashchange')); }, dKeep); await p.waitForTimeout(120);
  ok(noNative && dToday[0] === '2026-12-01' && /Dezember 2026/.test(dToday[1]) && dAll, 'Heute: Kalender statt Datumsfeld, Tag wählen springt dorthin, „Alle meine Klassen“ markiert alle Klassen ' + JSON.stringify([noNative, dToday, dAll]));
  // Kurzer Test mit Datum: fest am Tag, wandert nicht, wenn sich Stunden der Sequenz ändern; ohne Einheit in der Liste
  await p.evaluate(() => { const M = window.__mp; M.UI.cls = 'kl8'; M.UI.type = 'gym'; M.UI.gid.kl8 = 'a'; location.hash = 'heute'; location.hash = 'sequenz'; }); await p.waitForTimeout(200);
  await p.selectOption('#lnkind', 'test'); await p.selectOption('#lndur', '20'); await p.fill('#lntopic', 'Bruchterme');
  await pickDp('.dpbtn[data-t="form"]', '2026-12-08'); await p.click('[data-act="lnadd"]'); await p.waitForTimeout(250);
  const fx0 = await p.evaluate(() => { const M = window.__mp, x = M.lnDates('kl8.a').find(y => y.inLesson && y.title === 'Bruchterme'); return x ? { id: x.id, date: x.date, pinned: x.pinned } : null; });
  const fxUi = await p.evaluate(id => { const tr = [...document.querySelectorAll('.lnlist tr')].find(r => r.querySelector(`[data-id="${id}"]`)); return tr ? { fest: !!tr.querySelector('.pill.lnp'), unit: !!tr.querySelector('a[href^="#u-"]') } : null; }, fx0 && fx0.id);
  const fx1 = await p.evaluate(id => { const M = window.__mp, C = M.S.cls.kl8, r = C.seq.find(y => y.code === 'T2'); r.hours += 2; M.touch();
    const x = M.lnDates('kl8.a').find(y => y.id === id); r.hours -= 2; M.touch(); return x.date; }, fx0 && fx0.id);
  await p.click(`.lnlist [data-act="chkunpin"][data-id="${fx0 && fx0.id}"]`); await p.waitForTimeout(200);
  const fx2 = await p.evaluate(id => { const x = window.__mp.S.cls.kl8.checks.find(y => y.id === id); return x ? [x.date || null, !!x.code, x.n] : null; }, fx0 && fx0.id);
  await p.evaluate(() => { window.__mp.S.cls.kl8.checks = []; window.__mp.touch(); });
  ok(!!fx0 && fx0.date === '2026-12-08' && fx0.pinned === '2026-12-08' && fxUi && fxUi.fest && !fxUi.unit && fx1 === '2026-12-08' && fx2 && fx2[0] === null && fx2[1],
    'Kurzer Test mit Datum: „fest“, ohne Einheit, bleibt am Tag trotz mehr Stunden davor; „lösen“ hängt ihn an die Stunde ' + JSON.stringify([fx0, fxUi, fx1, fx2]));
  // Gespeicherter Plan mit alten Klassenarbeiten (GYM 6: A-KA1 …) wird einmal auf die Platzhalter mit Terminen umgestellt
  const kaMig = await p.evaluate(() => { const M = window.__mp, keep = JSON.parse(JSON.stringify(M.S.cls.kl6)), old = JSON.parse(JSON.stringify(keep));
    const map = { KA1: 'A-KA1', KA2: 'B-KA1', KA3: 'A-KA2', KA4: 'B-KA2' }; old.seq.forEach(r => { if (map[r.code]) r.code = map[r.code]; });
    delete old.kaV; old.groups.forEach(G => { G.pin = {}; });
    M.applyDoc('kl6', old); const C = M.S.cls.kl6, codes = C.seq.filter(r => /KA/.test(r.code)).map(r => r.code + '/' + r.strand).join(' ');
    const pins = Object.keys(C.groups[0].pin).length, kaV = C.kaV; M.S.cls.kl6 = keep; M.touch(); return { codes, pins, kaV }; });
  ok(kaMig.codes.split(' ').sort().join(' ') === 'KA1/A KA2/B KA3/A KA4/B' && kaMig.pins === 4 && kaMig.kaV === 1, 'Alter Plan: Klassenarbeiten auf Platzhalter mit Standardterminen umgestellt ' + JSON.stringify(kaMig));
  // Leistungsnachweis per Datum festlegen: Hauptstunde am Termin, der übrige Plan läuft darum herum; lösen gibt ihn frei
  await p.evaluate(() => { const M = window.__mp; M.UI.cls = 'kl8'; M.UI.gid.kl8 = 'a'; location.hash = 'sequenz'; }); await p.waitForTimeout(200);
  const pin0 = await p.evaluate(() => { const M = window.__mp, x = M.lnDates('kl8.a').find(y => y.code === 'KA1'); return { date: x.date, row: x.row, t5: M.schedule('kl8.a').rows.find(r => r.code === 'T5').start }; });
  const pinSel = `.dpbtn[data-t="ln"][data-row="${pin0.row}"]`;
  // Kalender: Ferien, freie Tage, Mathe-Tage und andere Leistungsnachweise markiert, Escape schließt
  await p.click(pinSel); await p.waitForTimeout(80);
  await p.evaluate(() => { const M = window.__mp; M.UI.dp.month = '2026-10'; M.dpMove(0); });
  const dpMarks = await p.evaluate(() => { const q = d => document.querySelector(`#dpop [data-d="${d}"]`), M = window.__mp, sc = M.schedule('kl8.a');
    const mathDay = Object.keys(sc.byDate).find(d => d.startsWith('2026-10') && sc.byDate[d].some(x => x.track !== 'SOL'));
    return { herbst: q('2026-10-12').classList.contains('off') && /Herbstferien/.test(q('2026-10-12').title), math: !!mathDay && q(mathDay).classList.contains('math'),
      we: q('2026-10-03').classList.contains('we'), legend: !!document.querySelector('#dpop .dpl') }; });
  await p.keyboard.press('Escape'); await p.waitForTimeout(80);
  const dpClosed = await p.evaluate(() => !document.getElementById('dpop'));
  const dpDot = await p.evaluate(() => { const M = window.__mp, x = M.lnDates('kl8.a').find(y => y.code !== 'KA1' && y.date); return x.date; });
  await p.click(pinSel); await p.waitForTimeout(80);
  await p.evaluate(d => { const M = window.__mp; M.UI.dp.month = d.slice(0, 7); M.dpMove(0); }, dpDot);
  const dotOk = await p.evaluate(d => !!document.querySelector(`#dpop [data-d="${d}"] .dpdot`), dpDot);
  await p.keyboard.press('Escape'); await p.waitForTimeout(80);
  ok(Object.values(dpMarks).every(Boolean) && dpClosed && dotOk, 'Kalender für Termine: Ferien, Wochenende, Mathe-Tage und andere Leistungsnachweise markiert, Escape schließt ' + JSON.stringify([dpMarks, dpClosed, dotOk]));
  await pickDp(pinSel, '2026-09-22');
  const pin1 = await p.evaluate(row => { const M = window.__mp, sc = M.schedule('kl8.a'), x = M.lnDates('kl8.a').find(y => y.row === row), r = sc.rows.find(y => y.id === row);
    const gaps = sc.slots.filter(s => s.track === 'A' && !s.cancelled && s.date <= '2026-12-01' && !s.lesson).length;
    return { date: x.date, pinned: x.pinned, slots: r.slots.map(s => s.date), t5: sc.rows.find(y => y.code === 'T5').start, gaps, seqPos: M.S.cls.kl8.seq.findIndex(y => y.id === row) }; }, pin0.row);
  // Tag ohne Mathestunde: nächste Stunde
  await pickDp(pinSel, '2026-09-23');
  const pin2 = await p.evaluate(row => window.__mp.lnDates('kl8.a').find(y => y.row === row).date, pin0.row);
  await p.click(`[data-act="lnunpin"][data-row="${pin0.row}"]`); await p.waitForTimeout(250);
  const pin3 = await p.evaluate(row => { const x = window.__mp.lnDates('kl8.a').find(y => y.row === row); return [x.date, x.pinned]; }, pin0.row);
  ok(pin1.date === '2026-09-22' && pin1.pinned === '2026-09-22' && pin1.slots.length === 2 && pin1.t5 > pin0.t5 && pin1.gaps === 0 && pin2 > '2026-09-23' && !!pin3[0] && pin3[0] < pin0.date && !pin3[1],
    'Leistungsnachweis per Datum: KA1 am 22.09., Plan läuft darum herum ohne Lücken, Tag ohne Stunde → nächste Stunde, lösen gibt den Termin frei ' + JSON.stringify([pin0, pin1, pin2, pin3]));
  // Kontrolle per Datum verlegen
  const chkMove = await p.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8; C.checks = [{ id: 'cx', kind: 'kk', title: 'Probe', code: 'T2', n: 1 }]; M.touch();
    M.setCheckDate('kl8.a', 'cx', '2026-10-01'); const x = M.lnDates('kl8.a').find(y => y.id === 'cx'); const pd = M.schedule('kl8.a').slots.filter(s => s.date >= '2026-10-01' && s.lesson && s.track !== 'SOL')[0].date; const r = [x.date, x.code, x.n, pd]; C.checks = []; M.touch(); return r; });
  ok(chkMove[0] === chkMove[3] && !!chkMove[1], 'Kontrolle per Datum in die Stunde dieses Tages verlegt ' + JSON.stringify(chkMove));

  // Lehrpläne Sachsen: alle Klassen GYM 5–12 und OS 5–10, OS ab 7 mit HS/RS, GYM 11/12 mit GK/LK
  const lp = await p.evaluate(() => { const C = window.PLAN_DATA.classes, k = Object.keys(C);
    const sum = id => C[id].seq.reduce((a, r) => a + (r[0] === 'P' ? 0 : r[2]), 0);
    return { n: k.length, os7: k.filter(x => C[x].type === 'os' && C[x].grade === 7).map(x => C[x].variant).join(','), os10: k.filter(x => C[x].type === 'os' && C[x].grade === 10).map(x => C[x].variant).join(','),
      g11: k.filter(x => C[x].type === 'gym' && C[x].grade === 11).map(x => C[x].variant).join(','), sum9: sum('gym9'), sum8hs: sum('os8hs'), zrw8hs: Object.values(C.os8hs.zrw).reduce((a, x) => a + x, 0) }; });
  ok(lp.n === 19 && lp.os7 === 'HS,RS' && lp.os10 === 'RS' && lp.g11 === 'GK,LK', 'Lehrpläne: 19 Klassen, OS 7 HS/RS, OS 10 nur RS, GYM 11 GK/LK ' + JSON.stringify(lp));
  // Sequenzen füllen das Schuljahr wie GYM 6/8: Stoff mindestens nach Zeitrichtwert, Klassenarbeiten, Wahlbereich, Abschluss
  const fill = await p.evaluate(() => { const M = window.__mp, C = window.PLAN_DATA.classes, bad = [];
    for (const id in C) { if (C[id].source !== 'lehrplan') continue;
      const sc = M.schedule(id + '.a'), seq = C[id].seq, stoff = seq.filter(r => /^\d/.test(r[0])).reduce((a, r) => a + r[2], 0);
      const zrw = Object.values(C[id].zrw).reduce((a, x) => a + x, 0), ka = seq.filter(r => /^KA/.test(r[0])).length;
      if (sc.cap.A !== sc.planned.A || stoff < zrw || ka !== 4) bad.push([id, sc.cap.A, sc.planned.A, stoff, zrw, ka].join(':')); }
    const g9 = C.gym9.seq.map(r => r[0]);
    const end12 = M.schedule('gym12gk.a').slots.reduce((a, s) => s.date > a ? s.date : a, '');
    const end10 = M.schedule('os10rs.a').slots.reduce((a, s) => s.date > a ? s.date : a, '');
    return { bad, g9: g9.includes('KA1') && g9.includes('KA4') && g9.includes('W1') && g9[g9.length - 1] === 'JA', end12, end10, ka: C.gym9.units.KA1.title }; });
  ok(fill.bad.length === 0 && fill.g9, 'Lehrplan-Sequenzen füllen das Schuljahr (Stoff ≥ Zeitrichtwert, 4 Klassenarbeiten bzw. Klausuren, Wahlbereich, Jahresabschluss) ' + JSON.stringify(fill));
  ok(fill.end12 < '2027-03-26' && fill.end12 >= '2027-03-15' && fill.end10 < '2027-05-15' && fill.end10 >= '2027-05-01', 'Abschlussklassen: GYM 12 bis vor Ostern, OS 10 bis vor Pfingsten ' + fill.end12 + ' ' + fill.end10);
  // alte, unveränderte Lehrplan-Sequenz (nur Zeitrichtwerte) wird beim Laden durch die neue Vorlage ersetzt
  const lpMig = await p.evaluate(() => { const M = window.__mp, C = window.PLAN_DATA.classes.os9hs, cur = M.S.cls.os9hs;
    const old = []; let lb = null;
    for (const [code] of C.seq) { if (!/^\d/.test(code)) continue; const l = code.split('.')[0]; if (lb && l !== lb) old.push({ id: 'p' + old.length, code: 'P', strand: 'A', hours: 1 }); lb = l; }
    const zrw = Object.values(C.zrw), units = C.seq.filter(r => /^\d/.test(r[0]));
    // Stunden der Einheiten so wählen, dass die Summe den Zeitrichtwerten entspricht
    let rest = zrw.reduce((a, x) => a + x, 0); const rows = [];
    units.forEach((r, i) => { const h = i === units.length - 1 ? rest : 1; rest -= h; rows.push({ id: 'u' + i, code: r[0], strand: 'A', hours: h }); });
    M.applyDoc('os9hs', { seq: rows.concat([{ id: 'pz', code: 'P', strand: 'A', hours: 1 }]), mode: 'nacheinander', atoms: {}, groups: cur.groups });
    const a = M.S.cls.os9hs.seq.some(r => /^KA/.test(r.code));
    M.applyDoc('os9hs', { seq: [{ id: 'x', code: '1.1', strand: 'A', hours: 3 }], mode: 'nacheinander', atoms: {}, groups: cur.groups });
    const b = M.S.cls.os9hs.seq.length === 1;
    M.applyDoc('os9hs', { seq: C.seq.map(([code, strand, hours], i) => ({ id: 's' + i, code, strand, hours })), mode: 'nacheinander', atoms: {}, groups: cur.groups });
    return [a, b]; });
  ok(lpMig[0] && lpMig[1], 'Alte Lehrplan-Sequenz wird ersetzt, eigene Sequenzen bleiben ' + JSON.stringify(lpMig));
  const noAtoms = await p.evaluate(() => { const C = window.PLAN_DATA.classes, bad = [];
    for (const id in C) for (const code in C[id].units) { const u = C[id].units[code];
      if (u.lb && !/^(W|P|KA|JA|A-KA|B-KA)/.test(code) && !u.atoms.length) bad.push(id + ':' + code);
      for (const a of u.atoms) if (!a.q || !a.a || !a.q2 || !a.a2 || !a.q3 || !a.a3) bad.push(id + ':' + a.id); }
    return bad; });
  ok(noAtoms.length === 0, 'Jede Lehrplan-Einheit hat Atome mit Aufgaben auf drei Stufen ' + JSON.stringify(noAtoms.slice(0, 5)));
  await p.evaluate(() => location.hash = 'einstellungen'); await p.waitForTimeout(150);
  await p.check('[data-act="mine"][data-k="os7hs"]'); await p.waitForTimeout(100);
  await p.check('[data-act="mine"][data-k="os7rs"]'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => window.__mp.UI.cls === 'os7rs' && window.__mp.UI.type === 'os'), 'Meine Klassen: OS 7 RS angehakt und gewählt');
  ok((await p.innerText('#ctx')).includes('7 HS') && (await p.innerText('#ctx')).includes('7 RS'), 'Leiste zeigt Chips 7 HS und 7 RS');
  await p.click('#ctx [data-act="pickg"][data-g="os7hs.a"]'); await p.waitForTimeout(150);
  await p.evaluate(() => location.hash = 'einheiten'); await p.waitForTimeout(200);
  const ein = await p.innerText('main');
  ok(ein.includes('Klasse 7 HS') && ein.includes('Anteile und Prozente') && ein.includes('Ziele der Klassenstufe'), 'Einheiten OS 7 HS aus dem Lehrplan mit Zielen');
  await p.screenshot({ path: path.join(OUT, 's_lehrplan_os7hs.png'), fullPage: false });
  await p.evaluate(() => { window.__mp.UI.planMore = true; location.hash = 'sequenz'; }); await p.waitForTimeout(200);
  ok((await p.innerText('main')).includes('Zeitrichtwert'), 'Sequenz OS 7 HS mit Zeitrichtwerten');
  await p.evaluate(() => location.hash = 'einstellungen'); await p.waitForTimeout(150);
  // Doppelstunde: ein Eintrag mit Dauer 2 belegt zwei aufeinanderfolgende Stunden
  const slotsWeek = () => p.evaluate(() => window.__mp.schedule('os7hs.a').slots.filter(s => s.date >= '2026-11-23' && s.date <= '2026-11-27').map(s => s.date.slice(8) + '/' + s.period).join(','));
  const dsBefore = await slotsWeek();
  await p.click('.ttv.cur [data-act="ttlen"][data-d="1"][data-j="0"][data-n="2"]'); await p.waitForTimeout(150);
  const dsAfter = await slotsWeek();
  ok(dsBefore.split(',').length === 4 && dsAfter.split(',').length === 5 && dsAfter.includes('23/2') && dsAfter.includes('23/3') && (await p.innerText('.ttv.cur')).includes('5 Unterrichtsstunden pro Woche'), 'Doppelstunde zählt im Plan als zwei Stunden ' + dsBefore + ' → ' + dsAfter);
  await p.click('.ttv.cur [data-act="ttlen"][data-d="1"][data-j="0"][data-n="1"]'); await p.waitForTimeout(150);
  // letzter Unterrichtstag: eigener Wert kürzt den Plan, zurücksetzen auf Schuljahresende
  await p.fill('input[data-act="lastday"]', '2027-06-30'); await p.dispatchEvent('input[data-act="lastday"]', 'change'); await p.waitForTimeout(150);
  const ld = await p.evaluate(() => [window.__mp.S.cls.os7hs.lastDay, window.__mp.schedule('os7hs.a').slots.every(s => s.date <= '2027-06-30')]);
  await p.click('[data-act="lastdayreset"]'); await p.waitForTimeout(150);
  ok(ld[0] === '2027-06-30' && ld[1] && (await p.evaluate(() => window.__mp.S.cls.os7hs.lastDay === undefined)), 'Letzter Unterrichtstag einstellbar und zurücksetzbar ' + JSON.stringify(ld));
  await p.uncheck('[data-act="mine"][data-k="os7hs"]'); await p.uncheck('[data-act="mine"][data-k="os7rs"]'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => window.__mp.UI.type === 'gym' && ['kl6', 'kl8'].includes(window.__mp.UI.cls)), 'Nach dem Abwählen zurück zu einer eigenen GYM-Klasse');
  // Neue Oberfläche: Notiz je Tag, Unterrichtsmodus, Lesezeichen, Zeitleiste und Woche
  await p.evaluate(() => { const M = window.__mp; M.UI.cls = 'kl8'; M.UI.type = 'gym'; M.UI.todayAll = false; M.UI.date = '2027-01-11'; M.UI.dateAuto = null; location.hash = 'heute'; window.dispatchEvent(new HashChangeEvent('hashchange')); }); await p.waitForTimeout(200);
  const ng = await p.evaluate(() => window.__mp.curG()), noteSel = `.tside textarea[data-act="note"][data-g="${ng}"]`;
  await p.fill(noteSel, 'Arbeitsblatt einsammeln'); await p.dispatchEvent(noteSel, 'change'); await p.waitForTimeout(80);
  const nNote = await p.evaluate(g => { const M = window.__mp, k = g.split('.')[0]; return (M.S.cls[k].groups.find(x => x.id === g.split('.')[1]).notes || {})['2027-01-11']; }, ng);
  const teachBtn = await p.$('.tcard [data-act="teach"]');
  let teach = null;
  if (teachBtn) {
    await teachBtn.click(); await p.waitForTimeout(150);
    const t0 = await p.evaluate(() => ({ card: !!document.querySelector('#overlay .ov-card.teach'), title: (document.querySelector('#overlay .ttitle') || {}).textContent || '', q: document.querySelectorAll('#overlay .tqs li').length, a: document.querySelectorAll('#overlay .tqa').length }));
    await p.keyboard.press(' '); await p.waitForTimeout(100);
    const a1 = await p.evaluate(() => document.querySelectorAll('#overlay .tqa').length);
    await p.keyboard.press('Escape'); await p.waitForTimeout(100);
    teach = Object.assign(t0, { a1, closed: await p.evaluate(() => document.getElementById('overlay').hidden) });
  }
  ok(nNote === 'Arbeitsblatt einsammeln' && teach && teach.card && teach.title.length > 3 && teach.a === 0 && (teach.q === 0 || teach.a1 === 1) && teach.closed, 'Heute: Notiz je Tag gespeichert; Unterrichtsmodus mit Thema, Fragen, Leertaste deckt eine Lösung auf, Esc schließt ' + JSON.stringify([nNote, teach]));
  await p.evaluate(() => { const M = window.__mp; M.UI.planView = 'week'; location.hash = 'plan'; }); await p.waitForTimeout(200);
  const wk = await p.evaluate(() => ({ cols: document.querySelectorAll('.wkcol').length, note: [...document.querySelectorAll('.wkc')].some(c => /Arbeitsblatt einsammeln/.test(c.textContent)), head: (document.querySelector('.wkbar b') || {}).textContent }));
  await p.click('.wkc:has(.wkn)'); await p.waitForTimeout(200);
  const wkGo = await p.evaluate(() => [location.hash, window.__mp.UI.date]);
  ok(wk.cols === 5 && wk.note && /KW 2/.test(wk.head) && wkGo[0] === '#heute' && wkGo[1] === '2027-01-11', 'Woche: Mo–Fr aller Klassen mit Notiz, Klick führt zum Tag auf der Heute-Seite ' + JSON.stringify([wk, wkGo]));
  await p.fill(noteSel, ''); await p.dispatchEvent(noteSel, 'change'); await p.waitForTimeout(80);
  await p.evaluate(() => { const M = window.__mp; M.UI.planView = 'timeline'; M.UI.planSel = null; location.hash = 'plan'; }); await p.waitForTimeout(200);
  const tl = await p.evaluate(() => ({ b: document.querySelectorAll('.tlb').length, f: document.querySelectorAll('.tlf').length, hol: document.querySelectorAll('.tlhol').length, now: !!document.querySelector('.tlnow'), ln: window.__mp.lnDates(window.__mp.curG()).filter(x => !x.inLesson && x.date).length }));
  await p.click('.tlb:not(.buf)'); await p.waitForTimeout(150);
  const tlEd = await p.evaluate(() => !!document.querySelector('.tled .pcard [data-act="hrs"]'));
  ok(tl.b > 10 && tl.f === tl.ln && tl.f >= 3 && tl.hol >= 4 && tl.now && tlEd, 'Zeitleiste: Einheiten als Blöcke, Leistungsnachweise als Fähnchen, Ferien, Heute-Linie; Klick öffnet die Bearbeitung ' + JSON.stringify([tl, tlEd]));
  const bm = await p.evaluate(() => { const s = document.querySelector('[data-act="bookmark"]'); return s ? { n: +s.dataset.n, row: +s.dataset.row, opts: s.options.length } : null; });
  let bmRes = null;
  if (bm && bm.n > 1) {
    const adj0 = await p.evaluate(g => JSON.stringify(window.__mp.S.cls[g.split('.')[0]].groups.find(x => x.id === g.split('.')[1]).adj || {}), ng);
    await p.selectOption('[data-act="bookmark"]', String(bm.n - 1)); await p.waitForTimeout(150);
    const after = await p.evaluate(([g, row]) => { const M = window.__mp, k = g.split('.')[0], G = M.S.cls[k].groups.find(x => x.id === g.split('.')[1]); return [(G.adj || {})[M.S.cls[k].seq[row].id] || 0, document.querySelector('[data-act="bookmark"]').dataset.n]; }, [ng, bm.row]);
    await p.click('#toast [data-act="undo"]'); await p.waitForTimeout(150);
    const adj2 = await p.evaluate(g => JSON.stringify(window.__mp.S.cls[g.split('.')[0]].groups.find(x => x.id === g.split('.')[1]).adj || {}), ng);
    bmRes = { after, same: adj0 === adj2 };
  }
  ok(bm && bm.opts > 1 && (!bmRes || (bmRes.after[0] >= 1 && bmRes.same)), 'Jahr: Lesezeichen „eine Stunde weniger geschafft“ verlängert die Einheit, rückgängig ' + JSON.stringify([bm, bmRes]));
  await p.evaluate(() => { const M = window.__mp; M.UI.planSel = null; M.UI.planView = 'timeline'; M.UI.date = '2026-11-17'; location.hash = 'heute'; }); await p.waitForTimeout(150);
  await p.waitForTimeout(900);

  // Speicherung im Browser (ohne Claude-Datenbank, z. B. GitHub Pages)
  await p.waitForTimeout(900);
  // Neuladen im selben Tab
  const p2 = p;
  await p.reload(); await p.waitForTimeout(400);
  await p.evaluate(() => { window.__mp.UI.listAll = true; window.__mp.UI.planAdj = true; });
  await p.evaluate(() => { location.hash = 'einstellungen'; }); await p.waitForTimeout(200);
  const kept = await p2.evaluate(() => { const m = window.__mp; return [m.S.settings.years.map(y => y.id).join(','), m.S.cls.kl8.groups[0].tt.length, m.S.cls.kl8.groups[0].off.length, document.getElementById('banner').dataset.kind, m.S.cls.kl8.groups.length]; });
  ok(kept[0] === '2026-27,2027-28' && kept[1] === 3 && kept[2] === 1 && kept[3] === 'local' && kept[4] === 2, 'Nach dem Neuladen ist alles noch da (localStorage) ' + JSON.stringify(kept));
  await p2.selectOption('#yearsel', '2027-28'); await p2.waitForTimeout(150);
  ok(await p2.evaluate(() => window.__mp.S.cls.kl8.groups[0].tt.length === 1 && window.__mp.cal().id === '2027-28'), 'Schuljahr 2027/28 aus dem Browser-Speicher geladen');
  ok(errs.length === 0, 'Keine Fehler in der Konsole ' + JSON.stringify(errs));

  /* ---------- Fachschaftsvorlage: Vorlage und persönliche Daten getrennt ----------
     Eigener Browser-Kontext; vorlage.js wird je Ladevorgang durch tplBody ersetzt. */
  let tplBody = { updated: null, classes: {} };
  const ctx3 = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  if (process.env.MATHJAX_JS) await ctx3.route(/cdnjs\.cloudflare\.com\/ajax\/libs\/mathjax\/.*tex-svg/, r => r.fulfill({ path: process.env.MATHJAX_JS, contentType: 'text/javascript' }));
  await ctx3.route(/\/vorlage\.js$/, r => r.fulfill({ contentType: 'text/javascript', body: 'window.PLAN_TEMPLATE=' + JSON.stringify(tplBody) + ';' }));
  const p3 = await ctx3.newPage(); const errs3 = [];
  p3.on('pageerror', e => errs3.push(e.message)); p3.on('console', m => { if (m.type() === 'error') errs3.push(m.text()); });
  // goto mit anderem #hash lädt nicht neu: daher Hash setzen und neu laden
  const load3 = async (hash) => { if (p3.url().startsWith(BASE)) { await p3.evaluate(h => { history.replaceState(null, '', '#' + h); }, hash || 'sequenz'); await p3.reload(); } else await p3.goto(BASE + 'index.html#' + (hash || 'sequenz'));
    await p3.waitForTimeout(400);
    await p3.evaluate(() => { const M = window.__mp; M.UI.date = '2026-11-17'; M.UI.cls = 'kl8'; M.UI.type = 'gym'; M.UI.obDismissed = true; document.getElementById('overlay').hidden = true; M.UI.ob = null; window.dispatchEvent(new HashChangeEvent('hashchange')); }); await p3.waitForTimeout(150); };
  const lp8 = await (async () => { await load3(); return p3.evaluate(() => window.__mp.LP.kl8.seq); })();
  const hrs = (seq, code) => (seq.find(r => (r.code || r[0]) === code) || {}).hours ?? (seq.find(r => r[0] === code) || [])[2];
  // 1. ohne Fachschaftsvorlage persönliche Daten anlegen: eigener Leistungsnachweis, fester KA-Termin, Mehrbedarf in T2
  const pers = await p3.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8;
    M.addLn('kl8', { kind: 'praes', topic: 'Daten', hours: 1, wdh: false, rueck: false, afterIdx: C.seq.findIndex(r => r.code === 'T2') });
    const ka1 = C.seq.find(r => r.code === 'KA1'); M.setLnDate('kl8.a', ka1.id, '2026-10-01');
    const t2 = C.seq.find(r => r.code === 'T2'); C.groups[0].adj[t2.id] = 1; M.commit('kl8');
    return { own: M.seqOwn('kl8', C), t2: t2.id, ka1: ka1.id, ln: Object.keys(C.ln) }; });
  ok(!pers.own && pers.ln.join() === 'PR1', 'Eigener Leistungsnachweis, Termin und Mehrbedarf zählen nicht als eigene Fassung ' + JSON.stringify(pers));
  await p3.waitForTimeout(900);
  // 2. Fachschaftsvorlage A: T1 eine Stunde mehr, ein zusätzliches Atom in T1 → wird still übernommen
  const tplA = await p3.evaluate(() => { const c = window.PLAN_DATA.classes.kl8, seq = window.__mp.LP.kl8.seq.map(r => r.slice());
    seq.find(r => r[0] === 'T1')[2] += 1;
    const atoms = { T1: c.units.T1.atoms.concat([{ id: 'T1.fs', l: 1, t: 'Fachschaftsatom', q: 'Frage FS?', a: 'Antwort FS' }]) };
    return { exported: '2026-11-10', mode: c.mode, seq, atoms, ln: {} }; });
  tplBody = { updated: '2026-11-10', classes: { kl8: tplA } };
  await load3();
  const sA = await p3.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8; const i = c => C.seq.findIndex(r => r.code === c);
    return { t1: C.seq.find(r => r.code === 'T1').hours, pr: i('PR1') === i('T2') + 1, pin: C.groups[0].pin[C.seq.find(r => r.code === 'KA1').id], adj: Object.values(C.groups[0].adj).join(),
      newer: M.tplNewer('kl8', C), own: M.seqOwn('kl8', C), fsAtom: M.atomsOf('kl8', 'T1').some(a => a.id === 'T1.fs'), toast: document.getElementById('toast').innerText, view: document.querySelector('main').innerText }; });
  ok(sA.t1 === hrs(lp8, 'T1') + 1 && sA.pr && sA.pin === '2026-10-01' && sA.adj === '1' && !sA.newer && !sA.own && sA.fsAtom, 'Neue Fachschaftsvorlage still übernommen, persönliche Daten bleiben ' + JSON.stringify(Object.assign({}, sA, { view: undefined, toast: undefined })));
  ok(sA.toast.includes('Neue Fachschaftsvorlage übernommen') && sA.view.includes('folgt der Vorlage') && sA.view.includes('Fachschaftsvorlage (Stand 10.11.2026)'), 'Hinweis nach dem Übernehmen und Stand in der Sequenz');
  await p3.screenshot({ path: path.join(OUT, 's_vorlage_folgt.png') });
  // 3. eigene Fassung: T3 zwei Stunden mehr, eigene Atome in T2
  await p3.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8; C.seq.find(r => r.code === 'T3').hours += 2;
    C.atoms.T2 = M.atomsOf('kl8', 'T2').map(a => Object.assign({}, a, { t: a.t + ' (eigene Fassung)' })); M.commit('kl8'); });
  await p3.waitForTimeout(900);
  // 4. Vorlage B: T4 eine Stunde weniger, Atome von T2 geändert, Präsentation PR1 der Fachschaft am Ende
  const tplB = await p3.evaluate(a => { const c = window.PLAN_DATA.classes.kl8, B = JSON.parse(JSON.stringify(a));
    B.seq.find(r => r[0] === 'T4')[2] -= 1; B.seq.push(['PR1', 'A', 1]);
    B.atoms.T2 = c.units.T2.atoms.map((x, i) => i ? x : Object.assign({}, x, { t: x.t + ' (Fachschaft)' }));
    B.ln = { PR1: { kind: 'praes', title: 'Präsentation: Fachschaft', stunden: ['Präsentation'] } }; B.exported = '2026-11-15'; return B; }, tplA);
  tplBody = { updated: '2026-11-15', classes: { kl8: tplB } };
  await load3();
  const sB = await p3.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8;
    return { t4: C.seq.find(r => r.code === 'T4').hours, newer: M.tplNewer('kl8', C), ln: Object.keys(C.ln).join(), prRows: C.seq.filter(r => /^PR/.test(r.code)).map(r => r.code).join(), diff: M.tplDiff('kl8', C), view: document.querySelector('main').innerText }; });
  ok(sB.t4 === hrs(lp8, 'T4') && sB.newer && sB.ln === 'PR2' && sB.prRows === 'PR2' && sB.view.includes('Neue Vorlage für') && sB.diff.some(x => x.includes('T3') && x.includes('T4')), 'Eigene Fassung: neue Vorlage nur als Hinweis, eigener PR1 wird zu PR2 ' + JSON.stringify(Object.assign({}, sB, { view: undefined })));
  await p3.screenshot({ path: path.join(OUT, 's_vorlage_neu.png') });
  await p3.click('[data-act="tpladopt"]'); await p3.waitForTimeout(200);
  const sC = await p3.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8;
    return { t3: C.seq.find(r => r.code === 'T3').hours, t4: C.seq.find(r => r.code === 'T4').hours, codes: C.seq.filter(r => /^PR/.test(r.code)).map(r => r.code).join(), pin: C.groups[0].pin[C.seq.find(r => r.code === 'KA1').id], newer: M.tplNewer('kl8', C), own: M.seqOwn('kl8', C) }; });
  ok(sC.t3 === hrs(tplB.seq, 'T3') && sC.t4 === hrs(tplB.seq, 'T4') && sC.codes.split(',').sort().join() === 'PR1,PR2' && sC.pin === '2026-10-01' && !sC.newer && !sC.own, 'Vorlage übernehmen: Sequenz der Fachschaft, eigene Leistungsnachweise und Termine bleiben ' + JSON.stringify(sC));
  await p3.click('#toast [data-act="undo"]'); await p3.waitForTimeout(200);
  ok(await p3.evaluate(() => window.__mp.tplNewer('kl8', window.__mp.S.cls.kl8)), 'Übernehmen ist rückgängig zu machen');
  await p3.click('[data-act="tplkeep"]'); await p3.waitForTimeout(200);
  const sD = await p3.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8; return [M.tplNewer('kl8', C), M.seqOwn('kl8', C), C.seq.find(r => r.code === 'T3').hours, document.querySelector('main').innerText.includes('eigene Fassung')]; });
  ok(!sD[0] && sD[1] && sD[2] === hrs(lp8, 'T3') + 2 && sD[3], 'Meine Fassung behalten: Hinweis weg, eigene Stunden bleiben ' + JSON.stringify(sD));
  // Atome: Hinweis in der Einheit T2, eigene behalten
  const t2i = await p3.evaluate(() => window.__mp.unitOrderOf('kl8').indexOf('T2'));
  await p3.evaluate(i => { location.hash = 'u-kl8-' + i; }, t2i); await p3.waitForTimeout(250);
  ok((await p3.innerText('main')).includes('Die Fachschaft hat die Atome dieser Einheit geändert'), 'Einheit zeigt geänderte Atome der Fachschaft');
  await p3.click('[data-act="atomkeep"]'); await p3.waitForTimeout(200);
  ok(await p3.evaluate(() => !window.__mp.atomsNewer('kl8', 'T2') && window.__mp.atomsOf('kl8', 'T2')[0].t.includes('eigene Fassung')), 'Meine Atome behalten');
  // 5. Export als Vorlage: ohne persönliche Daten, baut mit src/build_vorlage.js, eine neue Lehrkraft bekommt genau diese Sequenz
  await p3.evaluate(() => { location.hash = 'einstellungen'; }); await p3.waitForTimeout(250);
  const sett = await p3.innerText('main');
  ok(sett.includes('Fachschaftsvorlage') && sett.includes('eigene Fassung'), 'Einstellungen: Karte Fachschaftsvorlage mit Stand je Klasse');
  await p3.screenshot({ path: path.join(OUT, 's_vorlage_einstellungen.png'), fullPage: true });
  // Vorgabe der Fachschaft in den Einstellungen (eine Zeile je Schulart und Stufe), geht mit in die Vorlage
  await p3.fill('#reqcard input[data-key="gym-8"][data-kind="ka"]', '4'); await p3.dispatchEvent('#reqcard input[data-key="gym-8"][data-kind="ka"]', 'change'); await p3.waitForTimeout(150);
  const reqSet = await p3.evaluate(() => [window.__mp.lnReq('kl8'), JSON.stringify(window.__mp.S.settings.lnReq), document.querySelectorAll('#reqcard tbody tr').length]);
  ok(reqSet[0].ka === 4 && reqSet[1].includes('"gym-8"') && reqSet[2] >= 1, 'Einstellungen: Vorgabe der Fachschaft je Schulart und Stufe ' + JSON.stringify(reqSet));
  const [dl] = await Promise.all([p3.waitForEvent('download'), p3.click('[data-act="tplexport"][data-k="kl8"]')]);
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mpv-')), file = path.join(tmp, 'vorlage-kl8.json');
  await dl.saveAs(file);
  const ex = JSON.parse(fs.readFileSync(file, 'utf8'));
  const mySeq = await p3.evaluate(() => window.__mp.S.cls.kl8.seq.map(r => [r.code, r.strand, r.hours]));
  ok(ex.app === 'matheplaner-vorlage' && ex.id === 'kl8' && !ex.groups && !ex.tt && !ex.checks && ex.ln.PR2 && ex.atoms.T2 && JSON.stringify(ex.seq) === JSON.stringify(mySeq), 'Export: Sequenz, Atome, Leistungsnachweise, keine persönlichen Daten ' + JSON.stringify(Object.keys(ex)));
  const out = path.join(tmp, 'vorlage.js');
  require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'src', 'build_vorlage.js')], { env: Object.assign({}, process.env, { VORLAGE_SRC: tmp, VORLAGE_OUT: out }) });
  const built = fs.readFileSync(out, 'utf8'); const sb = { window: {} }; require('vm').runInNewContext(built, sb);
  tplBody = sb.window.PLAN_TEMPLATE;
  ok(ex.req && ex.req.ka === 4 && tplBody.classes.kl8.req && tplBody.classes.kl8.req.ka === 4, 'Export und build_vorlage.js: Vorgabe der Fachschaft (req) ' + JSON.stringify([ex.req, tplBody.classes.kl8.req]));
  fs.writeFileSync(path.join(tmp, 'kaputt.json'), JSON.stringify({ app: 'matheplaner-vorlage', id: 'kl8', mode: 'Stränge', seq: [['XYZ', 'A', 1]], atoms: {} }));
  let failed = false; try { require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'src', 'build_vorlage.js')], { env: Object.assign({}, process.env, { VORLAGE_SRC: tmp, VORLAGE_OUT: out }), stdio: 'pipe' }); } catch (e) { failed = String(e.stderr).includes('XYZ'); }
  ok(failed && fs.readFileSync(out, 'utf8') === built, 'build_vorlage.js prüft die Dateien und bricht bei unbekannten Kürzeln ab');
  const p4 = await ctx3.newPage(); await p4.evaluate(() => localStorage.clear()).catch(() => {});
  await p4.goto(BASE + 'index.html#sequenz'); await p4.evaluate(() => localStorage.clear()); await p4.reload(); await p4.waitForTimeout(400);
  const fresh = await p4.evaluate(() => { const M = window.__mp, C = M.S.cls.kl8; return { seq: C.seq.map(r => [r.code, r.strand, r.hours]), atom: M.atomsOf('kl8', 'T2')[0].t, unit: !!window.PLAN_DATA.classes.kl8.units.PR2, req: M.lnReq('kl8').ka }; });
  ok(JSON.stringify(fresh.seq) === JSON.stringify(mySeq) && fresh.atom.includes('eigene Fassung') && fresh.unit && fresh.req === 4, 'Neue Lehrkraft startet mit der exportierten Fachschaftsvorlage (auch Vorgabe der Fachschaft)');
  await p4.close();
  // 6. Erinnerung an die Sicherung nach 30 Tagen, wenn nur im Browser gespeichert wird
  tplBody = { updated: null, classes: {} };
  await p3.evaluate(() => { localStorage.setItem('mp-since', '2026-01-01'); localStorage.removeItem('mp-lastbackup'); });
  await load3('einstellungen');
  const bk1 = await p3.evaluate(() => [document.getElementById('banner').dataset.kind, document.getElementById('banner').innerText]);
  const [dl2] = await Promise.all([p3.waitForEvent('download'), p3.click('#dlbtn')]); await p3.waitForTimeout(150);
  const bk2 = await p3.evaluate(() => document.getElementById('banner').dataset.kind);
  ok(bk1[0] === 'backup' && bk1[1].includes('Noch keine Sicherung') && /sicherung/.test(dl2.suggestedFilename()) && bk2 === 'local', 'Erinnerung an die Sicherung, Datei-Download auch ohne Claude ' + JSON.stringify([bk1[0], bk2]));
  const foot = await p3.evaluate(() => { const b = document.getElementById('banner'), f = document.getElementById('footnote'); return { bannerHidden: b.hidden, foot: !f.hidden && f.textContent.includes('Gespeichert wird in diesem Browser') }; });
  ok(foot.bannerHidden && foot.foot, 'Hinweis „Gespeichert wird in diesem Browser“ steht im Footer statt oben ' + JSON.stringify(foot));
  ok(errs3.length === 0, 'Fachschaftsvorlage: keine Fehler in der Konsole ' + JSON.stringify(errs3));
  await ctx3.close();
  await b.close(); srv.close();
})();
