#!/usr/bin/env node
// 端到端可复查脚本：用自带 Chromium + Playwright 驱动真实页面，
// 覆盖：普通页五骨实锁 → 首增构造 → 两文件下载/回读 → 中段↔下段切换 →
//       独立接件页收两件 → 篡改 UV 拒收 → 拒收保留上一合格画面 → 灯向换光像素变化 →
//       390px 本地冷开复算 → 全新上下文打开工程复算 → 截图产物。
// 用法：先在项目根运行 python3 -m http.server 8000，再 node tools/e2e-browser.mjs
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { decodePNG } from '../src/pngcodec.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const art = join(root, 'artifacts', 'e2e');
const PW_DRIVER = process.env.PW_DRIVER || '/opt/pointwise-env/site-packages/playwright/driver/package/index.mjs';
const CHROME_BIN = process.env.CHROME_BIN || '/opt/pointwise-env/browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
const LIB_PATH = '/opt/pointwise-env/libs/lib/x86_64-linux-gnu:/opt/pointwise-env/libs/usr/lib/x86_64-linux-gnu';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8000';

mkdirSync(join(art, 'mid-browser'), { recursive: true });
mkdirSync(join(art, 'low-browser'), { recursive: true });
mkdirSync(join(art, 'sample'), { recursive: true });

const report = { startedAt: new Date().toISOString(), base: BASE, checks: [], errors: [], screenshots: [], downloads: [] };
function check(name, cond, detail = '') {
  report.checks.push({ name, pass: !!cond, detail: String(detail).slice(0, 600) });
  console.log(`${cond ? 'PASS' : 'FAIL'} · ${name}${detail ? ' — ' + String(detail).slice(0, 220) : ''}`);
  if (!cond) process.exitCode = 1;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitReady(page, ms = 30000) {
  await page.waitForFunction(() => document.getElementById('nc-metrics')?.dataset.ready === '1', { timeout: ms });
  await page.waitForFunction(() => window.__normalStation && window.__normalStation.state.busy === false, { timeout: ms });
}
async function saveDownload(page, btnId, path) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click(btnId)]);
  await dl.saveAs(path);
  report.downloads.push({ button: btnId, path: path.replace(root + '/', '') });
  return path;
}
function dataUrlToFile(dataUrl, path) {
  const b64 = dataUrl.split(',')[1];
  writeFileSync(path, Buffer.from(b64, 'base64'));
}

const { chromium } = await import(PW_DRIVER);
const browser = await chromium.launch({
  executablePath: CHROME_BIN,
  args: ['--no-sandbox', '--disable-gpu', '--force-color-profile=srgb'],
  env: { ...process.env, LD_LIBRARY_PATH: LIB_PATH },
});
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await context.newPage();
page.on('console', m => { if (m.type() === 'error') report.errors.push('console: ' + m.text()); });
page.on('pageerror', e => report.errors.push('pageerror: ' + e.message));

try {
  // ---------- 1) 普通页：选班用轴套、上新衣、按原角档实锁五骨 ----------
  await page.goto(`${BASE}/index.html`, { waitUntil: 'networkidle' });
  await page.selectOption('#mode', 'work');
  await page.click('#new');
  for (let i = 0; i < 5; i++) {
    await page.waitForSelector('#lock:not([disabled])', { timeout: 8000 });
    await page.click('#lock');
    await sleep(150);
  }
  await page.waitForFunction(() => document.getElementById('physical').textContent.includes('已实际锁 5/5'), { timeout: 8000 });
  const physical = await page.textContent('#physical');
  check('普通页五骨按 [0,45,90,135,180] 实锁', /已实际锁 5\/5/.test(physical) && /\[?0°?[^\d]*45/.test(physical + (await page.textContent('#bones'))), physical.replace(/\s+/g, ' ').slice(0, 160));

  // 下载原班档与真实顶点 CSV 作为同一校验样
  await saveDownload(page, '#save', join(art, 'sample', 'sleeve-shift-e2e.json'));
  await saveDownload(page, '#meshcsv', join(art, 'sample', 'sleeve-vertices-e2e.csv'));
  const csv = readFileSync(join(art, 'sample', 'sleeve-vertices-e2e.csv'), 'utf8');
  check('真实顶点 CSV 为 97 行（表头+96）且 vertex=c+1', csv.trim().split('\n').length === 97 && /,1,/.test(csv) && /,8,/.test(csv));

  // ---------- 2) 首增：默认中段重点自动构造 ----------
  await waitReady(page);
  const midSummary = await page.evaluate(() => window.__normalStation.summary());
  const midGood = midSummary.good[1];
  check('首增中段稿浏览器内解码复算合格且全局≤1.4', midGood?.ok && midGood.max <= 1.4, JSON.stringify(midGood));
  check('中段重点 RMS≈0.196（锚定量化底）', midGood && Math.abs(midGood.rms[1] - 0.196) < 0.02, midGood?.rms.map(x => +x.toFixed(3)).join('/'));
  await page.screenshot({ path: join(art, '01-index-middle-390.png'), fullPage: true });
  report.screenshots.push('artifacts/e2e/01-index-middle-390.png');

  // 两文件下载（中段）
  await saveDownload(page, '#nc-dl-png', join(art, 'mid-browser', 'normal.png'));
  await saveDownload(page, '#nc-dl-json', join(art, 'mid-browser', 'material.json'));
  const midPng = decodePNG(readFileSync(join(art, 'mid-browser', 'normal.png')));
  const midDoc = JSON.parse(readFileSync(join(art, 'mid-browser', 'material.json'), 'utf8'));
  check('浏览器下载的中段 PNG 可被 Node 解码且尺寸与 JSON 一致', midPng.width === midDoc.texture.width && midPng.height === midDoc.texture.height, `${midPng.width}x${midPng.height}`);
  check('中段 JSON 内嵌真实原班档且无高模法线数组', !!midDoc.source?.archive?.session && !JSON.stringify(midDoc).includes('hpNormals') && midDoc.format === 'sleeve-normal-material-v1');

  // ---------- 3) 灯向改变真实换光像素 + 下载同一画布 ----------
  await page.evaluate(() => { const el = document.getElementById('nc-az'); el.value = '35'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(200);
  const lightA = await page.evaluate(() => document.getElementById('nc-preview').toDataURL('image/png'));
  await page.evaluate(() => { const el = document.getElementById('nc-az'); el.value = '128'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(200);
  const lightB = await page.evaluate(() => document.getElementById('nc-preview').toDataURL('image/png'));
  dataUrlToFile(lightA, join(art, 'mid-browser', 'light-az35-canvas.png'));
  dataUrlToFile(lightB, join(art, 'mid-browser', 'light-az128-canvas.png'));
  const la = decodePNG(readFileSync(join(art, 'mid-browser', 'light-az35-canvas.png')));
  const lb = decodePNG(readFileSync(join(art, 'mid-browser', 'light-az128-canvas.png')));
  let diff = 0;
  for (let i = 0; i < la.rgba.length; i += 4) if (Math.abs(la.rgba[i] - lb.rgba[i]) + Math.abs(la.rgba[i + 1] - lb.rgba[i + 1]) + Math.abs(la.rgba[i + 2] - lb.rgba[i + 2]) > 8) diff++;
  check('UV 审样图改灯向后真实像素变化', diff > 200, `diffPixels=${diff}`);
  await saveDownload(page, '#nc-lightpng', join(art, 'mid-browser', 'uv-light-review-download.png'));

  // ---------- 4) 实际切换重点到下段：重新构造，两份真实稿 ----------
  await page.selectOption('#nc-focus', '2');
  await waitReady(page);
  await sleep(400);
  const lowSummary = await page.evaluate(() => window.__normalStation.summary());
  const lowGood = lowSummary.good[2], midGoodAfter = lowSummary.good[1];
  check('切换下段后下段稿合格且全局≤1.4', lowGood?.ok && lowGood.max <= 1.4, JSON.stringify(lowGood));
  check('切换证明：下段 RMS 改善（mid稿下段 > low稿下段 +0.1）', midGoodAfter.rms[2] - lowGood.rms[2] > 0.1, `midLow=${midGoodAfter.rms[2].toFixed(3)} lowLow=${lowGood.rms[2].toFixed(3)}`);
  check('切换代价：中段 RMS 上升（low稿中段 > mid稿中段 +0.3）', lowGood.rms[1] - midGoodAfter.rms[1] > 0.3, `midMid=${midGoodAfter.rms[1].toFixed(3)} lowMid=${lowGood.rms[1].toFixed(3)}`);
  await page.screenshot({ path: join(art, '02-index-lower-390.png'), fullPage: true });
  report.screenshots.push('artifacts/e2e/02-index-lower-390.png');
  await saveDownload(page, '#nc-dl-png', join(art, 'low-browser', 'normal.png'));
  await saveDownload(page, '#nc-dl-json', join(art, 'low-browser', 'material.json'));
  const lowDoc = JSON.parse(readFileSync(join(art, 'low-browser', 'material.json'), 'utf8'));
  check('两份交付 UV 不同、PNG 字节不同（非重复签稿）', JSON.stringify(midDoc.uv) !== JSON.stringify(lowDoc.uv)
    && !readFileSync(join(art, 'mid-browser', 'normal.png')).equals(readFileSync(join(art, 'low-browser', 'normal.png'))));
  // 切换留档表的下载按钮也能取到中段稿
  await saveDownloadVia(page, 'button[data-dl-focus="1"][data-kind="png"]', join(art, 'switch-table-mid.png'));

  // 桌面宽截一张审样区块
  await page.setViewportSize({ width: 1280, height: 900 });
  await sleep(300);
  await page.locator('#normal-station').screenshot({ path: join(art, '00-normal-station-desktop.png') });
  report.screenshots.push('artifacts/e2e/00-normal-station-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });

  // 保存普通工程（当前为下段稿）
  await saveDownload(page, '#nc-project-save', join(art, 'sleeve-normal-project.json'));
  const project = JSON.parse(readFileSync(join(art, 'sleeve-normal-project.json'), 'utf8'));
  check('普通工程含材质文档与实际 PNG dataURL', project.format === 'sleeve-normal-project-v1' && !!project.pngDataUrl?.startsWith('data:image/png') && project.material.format === 'sleeve-normal-material-v1');

  // ---------- 5) 独立接件页：仅选两件 ----------
  const rv = await context.newPage();
  rv.on('console', m => { if (m.type() === 'error') report.errors.push('review console: ' + m.text()); });
  rv.on('pageerror', e => report.errors.push('review pageerror: ' + e.message));
  await rv.goto(`${BASE}/review.html`, { waitUntil: 'networkidle' });
  await rv.setInputFiles('#rv-png', join(art, 'mid-browser', 'normal.png'));
  await rv.setInputFiles('#rv-json', join(art, 'mid-browser', 'material.json'));
  await rv.waitForSelector('#rv-verdict[data-state="accept"]', { timeout: 20000 });
  const rvMidText = await rv.textContent('#rv-verdict');
  check('接件页接收浏览器下载的中段两件', /^收/.test(rvMidText), rvMidText.slice(0, 200));
  await rv.screenshot({ path: join(art, '03-review-mid-390.png'), fullPage: true });
  report.screenshots.push('artifacts/e2e/03-review-mid-390.png');

  await rv.setInputFiles('#rv-png', join(art, 'low-browser', 'normal.png'));
  await rv.setInputFiles('#rv-json', join(art, 'low-browser', 'material.json'));
  await rv.waitForSelector('#rv-verdict[data-state="accept"]', { timeout: 20000 });
  check('接件页接收下段两件', /^收/.test(await rv.textContent('#rv-verdict')));
  await rv.screenshot({ path: join(art, '04-review-low-390.png'), fullPage: true });
  report.screenshots.push('artifacts/e2e/04-review-low-390.png');

  // ---------- 6) 篡改自检：正确 PNG + 改变 UV（自报 passed）必须拒收 ----------
  await rv.click('#rv-tamper');
  await rv.waitForSelector('#rv-tamper-result.rv-tamper-ok', { timeout: 10000 });
  const tamperText = await rv.textContent('#rv-tamper-result');
  check('接件页篡改 UV 自检拒收（忽略自报 passed）', /篡改件被独立拒收/.test(tamperText), tamperText.slice(0, 240));
  await rv.screenshot({ path: join(art, '05-tamper-reject-390.png'), fullPage: true });
  report.screenshots.push('artifacts/e2e/05-tamper-reject-390.png');

  // ---------- 7) 拒收保留上一合格件画面：回到中段，再喂篡改中段 JSON ----------
  await rv.setInputFiles('#rv-png', join(art, 'mid-browser', 'normal.png'));
  await rv.setInputFiles('#rv-json', join(art, 'mid-browser', 'material.json'));
  await rv.waitForSelector('#rv-verdict[data-state="accept"]', { timeout: 15000 });
  const prevPreview = await rv.evaluate(() => document.getElementById('rv-preview').toDataURL());
  const tamperedMid = structuredCloneSafe(midDoc);
  tamperedMid.construction.selfReport.qualified = true;
  tamperedMid.uv[16][0][0] = Math.min(1, tamperedMid.uv[16][0][0] + 0.08);
  writeFileSync(join(art, 'tampered-mid.material.json'), JSON.stringify(tamperedMid, null, 2));
  await rv.setInputFiles('#rv-json', join(art, 'tampered-mid.material.json'));
  await rv.waitForSelector('#rv-verdict[data-state="reject"]', { timeout: 15000 });
  await sleep(300);
  const keptPreview = await rv.evaluate(() => document.getElementById('rv-preview').toDataURL());
  check('拒收新件后上一合格件画面保留（画布像素不变）', keptPreview === prevPreview);
  const keepNote = await rv.textContent('#rv-keep');
  check('保留提示指向历史合格件', /保留上一合格件/.test(keepNote), keepNote.slice(0, 120));
  await rv.screenshot({ path: join(art, '06-reject-keeps-previous-390.png'), fullPage: true });
  report.screenshots.push('artifacts/e2e/06-reject-keeps-previous-390.png');

  // 页面可设像素/角度线：先重新载入合格中段两件，再把角线调到 0.5° 应拒收、调回 1.4 应收
  await rv.setInputFiles('#rv-png', join(art, 'mid-browser', 'normal.png'));
  await rv.setInputFiles('#rv-json', join(art, 'mid-browser', 'material.json'));
  await rv.waitForSelector('#rv-verdict[data-state="accept"]', { timeout: 15000 });
  await rv.evaluate(() => { const el = document.getElementById('rv-angle'); el.value = '0.5'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await rv.waitForSelector('#rv-verdict[data-state="reject"]', { timeout: 10000 });
  const tightVerdict = await rv.textContent('#rv-verdict');
  check('接收角线页面可设且 0.5° 下拒收', tightVerdict.includes('超过硬线'), tightVerdict.slice(0, 160));
  await rv.evaluate(() => { const el = document.getElementById('rv-angle'); el.value = '1.4'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await rv.waitForSelector('#rv-verdict[data-state="accept"]', { timeout: 10000 });
  check('角线调回 1.4° 重新接收', /^收/.test(await rv.textContent('#rv-verdict')));
  await rv.close();

  // ---------- 8) 390px 全新页面（同上下文，localStorage 冷开）依据真实文件复算 ----------
  const cold = await context.newPage();
  cold.on('pageerror', e => report.errors.push('cold pageerror: ' + e.message));
  await cold.goto(`${BASE}/index.html`, { waitUntil: 'networkidle' });
  await cold.waitForFunction(() => window.__normalStation && window.__normalStation.summary().good.some(g => g && g.ok), { timeout: 20000 });
  await sleep(800);
  const coldSummary = await cold.evaluate(() => window.__normalStation.summary());
  const coldGood = coldSummary.good.map(g => g ? { f: g.focus, max: Number(g.max.toFixed(3)), ok: g.ok } : null);
  const coldPass = coldSummary.good.some(g => g && g.ok && g.max <= 1.4);
  check('手机冷开（localStorage）后依据内嵌真实 PNG/UV 复算出合格件', coldPass, JSON.stringify(coldGood));
  await cold.screenshot({ path: join(art, '07-cold-reopen-390.png'), fullPage: true });
  report.screenshots.push('artifacts/e2e/07-cold-reopen-390.png');
  await cold.close();

  // ---------- 9) 全新上下文（无 localStorage/生产状态）打开工程文件复算 ----------
  const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const fp = await fresh.newPage();
  fp.on('pageerror', e => report.errors.push('fresh pageerror: ' + e.message));
  await fp.goto(`${BASE}/index.html`, { waitUntil: 'networkidle' });
  await fp.setInputFiles('#nc-project-open', join(art, 'sleeve-normal-project.json'));
  await fp.waitForFunction(() => document.getElementById('nc-metrics')?.dataset.ready === '1' && window.__normalStation.summary().currentFocus === 2, { timeout: 20000 });
  await sleep(500);
  const freshSummary = await fp.evaluate(() => window.__normalStation.summary());
  check('全新页面打开工程后按真实文件复算通过（下段）', freshSummary.good[2]?.ok && Math.abs(freshSummary.good[2].max - 1.3574) < 0.01, JSON.stringify(freshSummary.good[2]));
  await fp.screenshot({ path: join(art, '08-project-open-fresh-390.png'), fullPage: true });
  report.screenshots.push('artifacts/e2e/08-project-open-fresh-390.png');
  await fresh.close();

  check('浏览器控制台无错误', report.errors.length === 0, report.errors.slice(0, 5).join(' | '));
} catch (e) {
  report.fatal = e.stack || String(e);
  console.error('E2E FATAL:', e);
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(art, 'e2e-report.json'), JSON.stringify(report, null, 2));
  console.log(`\nE2E report: artifacts/e2e/e2e-report.json (${report.checks.filter(c => c.pass).length}/${report.checks.length} checks passed, ${report.errors.length} console errors)`);
  await browser.close();
}

async function saveDownloadVia(page, selector, path) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click(selector)]);
  await dl.saveAs(path);
  report.downloads.push({ button: selector, path: path.replace(root + '/', '') });
}
function structuredCloneSafe(obj) { return JSON.parse(JSON.stringify(obj)); }
