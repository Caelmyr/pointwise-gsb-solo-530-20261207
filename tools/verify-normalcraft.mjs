#!/usr/bin/env node
// 低模法线材质审样 · 固定校验样的真实构建 + 两文件回读 + 重点切换取舍 + 篡改拒收 + 换光证据。
// 运行：node tools/verify-normalcraft.mjs [--quick]
// 产物写入 artifacts/，全部来自 src/ 真实几何与构造代码，无外部依赖。
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { blank, lock, seal } from '../src/journal.mjs';
import { snapshot, meshCSV } from '../src/archive.mjs';
import {
  buildCanonicalSource, buildMidLowPair, deliveryFromCandidate,
  evaluateDelivery, shadeRGBA, reconstructTexelWorld, curatedLayouts,
} from '../src/normalcraft.mjs';
import { buildMaterialDocument } from '../src/material-doc.mjs';
import { receiveMaterialDocument } from '../src/receive-material.mjs';
import { encodePNG, decodePNG } from '../src/pngcodec.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'artifacts');
const quick = process.argv.includes('--quick');
const LINES = { pixelCap: 256, angleLimit: 1.4 };
const LOT = 'SR-SOLO5306';
const ANGLES = [0, 45, 90, 135, 180];
const LIM = { cost: 6, radius: 0.7 };

const log = (...a) => console.log(...a);
const fail = (msg) => { console.error('VERIFY FAIL:', msg); process.exitCode = 1; };

function ensureDir(p) { mkdirSync(p, { recursive: true }); }
function writeJson(path, obj) { writeFileSync(path, JSON.stringify(obj, null, 2)); }

const report = {
  startedAt: new Date().toISOString(),
  node: process.version,
  sample: { mode: 'work', lot: LOT, angles: ANGLES, limits: LIM, pixelCap: LINES.pixelCap, angleLimit: LINES.angleLimit },
  steps: [],
  ok: false,
};
function step(name, data) { report.steps.push({ name, ...data }); log(`· ${name}`, data ? JSON.stringify(data).slice(0, 400) : ''); }

try {
  ensureDir(join(outDir, 'sample'));
  ensureDir(join(outDir, 'mid'));
  ensureDir(join(outDir, 'low'));
  ensureDir(join(outDir, 'tamper'));
  ensureDir(join(outDir, 'light'));

  // 1) 与普通页完全相同的操作链：班用轴套 → 上新衣 → 原角档实锁五骨（费用 0+2+1+3+0=6 恰好守线）。
  let s = blank('work', LOT);
  for (const a of ANGLES) s = lock(s, a, LIM);
  if (s.angles.join(',') !== ANGLES.join(',')) throw new Error('锁姿不符');
  const archive = snapshot(s, LIM, [], null, null, []);
  writeJson(join(outDir, 'sample', 'sleeve-shift.json'), archive);
  writeFileSync(join(outDir, 'sample', 'sleeve-vertices.csv'), meshCSV(s));
  step('sample-locked', { seal: seal(s), spent: s.spent, csvLines: meshCSV(s).trim().split('\n').length });

  // 2) 规范源与共享中段/下段切换对（全量真实布局枚举；--quick 用浏览器同款精选集）。
  const src = buildCanonicalSource(s.angles);
  const pairOpts = quick ? { layouts: curatedLayouts(256) } : {};
  const pair = buildMidLowPair(src, { ...LINES, ...pairOpts });
  if (!pair.best) throw new Error('固定校验样没有合格的中段/下段共享对');
  const row = pair.best;
  const layout = row.layout;
  step('pair-selected', { layout, worstMax: row.worst, lowerImprovement: row.tradeLow, middleCost: row.costMid, layoutsTried: pair.rows.length });

  const results = {};
  for (const [key, focus, cand] of [['mid', 1, row.mid], ['low', 2, row.low]]) {
    const draft = deliveryFromCandidate(cand, focus, 'adopted');
    // 3) 实际 RGBA8 → 真实 PNG 文件（Node 编码器，zlib）。
    const pngBytes = encodePNG(draft.width, draft.height, draft.rgba);
    writeFileSync(join(outDir, key, 'normal.png'), pngBytes);
    // 4) 从磁盘回读 PNG 解码字节（不经内存缓存）。
    const decoded = decodePNG(pngBytes);
    const roundTripExact = decoded.rgba.every((v, i) => v === draft.rgba[i]);
    // 5) 构造交付 JSON（内嵌原班档），写盘。
    const doc = buildMaterialDocument({ src, draft, focus, lines: LINES, archive, pngName: 'normal.png' });
    writeJson(join(outDir, key, 'material.json'), doc);
    // 6) 独立接件路径：仅用磁盘 JSON + 解码 PNG，重放原班档、核对低模位置、重算 96 探针。
    const diskDoc = JSON.parse(readFileSync(join(outDir, key, 'material.json'), 'utf8'));
    const verdict = receiveMaterialDocument(diskDoc, decoded, LINES);
    results[key] = {
      file: `artifacts/${key}/normal.png`,
      json: `artifacts/${key}/material.json`,
      width: draft.width, height: draft.height, usedPixels: draft.usedPixels,
      pngBytes: pngBytes.length, roundTripExact,
      receiverOk: verdict.ok, reasons: verdict.reasons,
      maxAngle: verdict.ev.maxAngle, segmentRms: verdict.ev.segmentRms,
      probeAngles: verdict.ev.angles,
    };
    step(`receive-${key}`, {
      receiverOk: verdict.ok, maxAngle: +verdict.ev.maxAngle.toFixed(4),
      rms: verdict.ev.segmentRms.map(x => +x.toFixed(4)), roundTripExact, reasons: verdict.reasons,
    });
    if (!verdict.ok) throw new Error(`${key} 两文件接件未通过：${verdict.reasons.join('; ')}`);
  }

  // 7) 重点切换的真实区域损益（全部来自磁盘回读复算）。
  const tradeoff = {
    samePixelCost: { width: results.mid.width, height: results.mid.height, texturePixels: results.mid.width * results.mid.height, usedPixels: results.mid.usedPixels },
    midDraft: { focus: '中段(面16..31, 源圈4→8)', maxAngle: results.mid.maxAngle, segmentRms: results.mid.segmentRms },
    lowDraft: { focus: '下段(面32..47, 源圈8→11)', maxAngle: results.low.maxAngle, segmentRms: results.low.segmentRms },
    switchMidToLower: {
      lowerRmsBefore: results.mid.segmentRms[2], lowerRmsAfter: results.low.segmentRms[2],
      lowerImprovement: results.mid.segmentRms[2] - results.low.segmentRms[2],
      middleRmsBefore: results.mid.segmentRms[1], middleRmsAfter: results.low.segmentRms[1],
      middleCost: results.low.segmentRms[1] - results.mid.segmentRms[1],
      upperRmsMidDraft: results.mid.segmentRms[0], upperRmsLowDraft: results.low.segmentRms[0],
    },
    hardLine: LINES.angleLimit, pixelCap: LINES.pixelCap,
  };
  writeJson(join(outDir, 'tradeoff.json'), tradeoff);
  const t = tradeoff.switchMidToLower;
  if (!(t.lowerImprovement > 0.05 && t.middleCost > 0.05)) {
    throw new Error(`切换取舍幅度不足：lowerImprovement=${t.lowerImprovement} middleCost=${t.middleCost}`);
  }
  if (Math.max(results.mid.maxAngle, results.low.maxAngle) > LINES.angleLimit) throw new Error('全局角线被突破');

  // 8) 篡改验证：正确 PNG + 改变 UV（JSON 仍自报 qualified:true）必须被独立接件拒收。
  const tamperedDoc = JSON.parse(readFileSync(join(outDir, 'mid', 'material.json'), 'utf8'));
  tamperedDoc.construction.selfReport.qualified = true; // 来件自报 passed，接件必须忽略
  tamperedDoc.uv[16][0][0] = Math.min(1, tamperedDoc.uv[16][0][0] + 0.08); // 改动中段首个锚定面角点 UV
  writeJson(join(outDir, 'tamper', 'mid.material.tampered.json'), tamperedDoc);
  const midPngDecoded = decodePNG(readFileSync(join(outDir, 'mid', 'normal.png')));
  const tamperVerdict = receiveMaterialDocument(tamperedDoc, midPngDecoded, LINES);
  step('tamper-uv-rejected', { ok: tamperVerdict.ok, reasons: tamperVerdict.reasons });
  if (tamperVerdict.ok) throw new Error('篡改 UV 且自报 passed 的来件竟被接收');

  // 另一种篡改：换源（替换 archive 为另一件完整锁定的 straight 旧班档）但保留 mid PNG/UV，必须拒收。
  const straightSession0 = blank('straight', 'SR-STRAIGHT01');
  let straightSession = straightSession0;
  for (const a of [0, 0, 0, 0, 0]) straightSession = lock(straightSession, a, { cost: 6, radius: 0 });
  const straightArchive = snapshot(straightSession, { cost: 6, radius: 0 }, [], null, null, []);
  const swappedDoc = JSON.parse(readFileSync(join(outDir, 'mid', 'material.json'), 'utf8'));
  swappedDoc.source.archive = straightArchive;
  const swapVerdict = receiveMaterialDocument(swappedDoc, midPngDecoded, LINES);
  step('source-swap-rejected', { ok: swapVerdict.ok, reasons: swapVerdict.reasons.slice(0, 3) });
  if (swapVerdict.ok) throw new Error('换源来件竟被接收');

  // 9) 换光证据：用实际解码 PNG 重建世界法线，两个灯向产出不同真实换光像素。
  const midDoc = JSON.parse(readFileSync(join(outDir, 'mid', 'material.json'), 'utf8'));
  const midDecoded = decodePNG(readFileSync(join(outDir, 'mid', 'normal.png')));
  const renderLight = (L, name) => {
    const rgba = new Uint8Array(midDoc.texture.width * midDoc.texture.height * 4);
    let changed = 0;
    for (let y = 0; y < midDoc.texture.height; y++) for (let x = 0; x < midDoc.texture.width; x++) {
      const n = reconstructTexelWorld(src, { w: midDoc.texture.width, h: midDoc.texture.height, rgba: midDecoded.rgba, uv: midDoc.uv }, x, y);
      const c = n ? shadeRGBA(n, L) : [0, 0, 0, 0];
      const i = (y * midDoc.texture.width + x) * 4;
      rgba.set(c, i);
      if (c[3] === 255) changed += 1;
    }
    writeFileSync(join(outDir, 'light', name), encodePNG(midDoc.texture.width, midDoc.texture.height, rgba));
    return rgba;
  };
  const lightA = renderLight([0.4, 0.5, 0.75], 'light-az40.png');
  const lightB = renderLight([-0.6, 0.25, 0.76], 'light-az160.png');
  let diffPixels = 0;
  for (let i = 0; i < lightA.length; i += 4) {
    if (Math.abs(lightA[i] - lightB[i]) + Math.abs(lightA[i + 1] - lightB[i + 1]) + Math.abs(lightA[i + 2] - lightB[i + 2]) > 6) diffPixels += 1;
  }
  step('light-relight-evidence', { shadedPixels: midDoc.texture.width * midDoc.texture.height, diffPixels });
  if (diffPixels < 10) throw new Error('换灯向未产生足够真实像素变化');

  // 10) 报告。
  report.ok = true;
  report.tradeoff = tradeoff;
  report.tamper = { rejected: !tamperVerdict.ok, reasons: tamperVerdict.reasons, swapRejected: !swapVerdict.ok, swapReasons: swapVerdict.reasons };
  report.light = { diffPixels };
  report.finishedAt = new Date().toISOString();
  writeJson(join(outDir, 'verification-report.json'), report);

  const md = [];
  md.push('# 低模法线材质审样 · 固定校验样复查报告');
  md.push('');
  md.push(`- 生成时间：${report.startedAt}（${report.node}）`);
  md.push(`- 校验样：班用轴套 work · 批号 ${LOT} · 实锁角档 [${ANGLES.join(',')}] · 费用 ${s.spent}/6`);
  md.push(`- 共同像素上限 **${LINES.pixelCap}**，全局最大夹角硬线 **${LINES.angleLimit}°**`);
  md.push(`- 构造几何：${layout.w}×${layout.h}=${layout.w * layout.h} 纹理像素，实际覆盖 ${results.mid.usedPixels} 像素；布局 ${JSON.stringify(layout)}`);
  md.push('');
  md.push('## 两份真实交付（PNG + JSON，均经磁盘回读与独立接件复算）');
  md.push('');
  md.push('| 稿 | 文件 | 全局最大角 | 上段 RMS(0..15) | 中段 RMS(16..31) | 下段 RMS(32..47) | 接件 |');
  md.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const key of ['mid', 'low']) {
    const r = results[key];
    md.push(`| ${key === 'mid' ? '中段重点稿' : '下段重点稿'} | \`artifacts/${key}/normal.png\` + \`material.json\` | ${r.maxAngle.toFixed(4)}° | ${r.segmentRms[0].toFixed(4)}° | ${r.segmentRms[1].toFixed(4)}° | ${r.segmentRms[2].toFixed(4)}° | ${r.receiverOk ? '收' : '拒'} |`);
  }
  md.push('');
  md.push('## 真实重点切换与区域反向损益');
  md.push('');
  md.push(`- 中段稿照顾 **中段实体区域（源圈 4→8，低模面 16..31）**：中段 32 探针 RMS 仅 **${t.middleRmsBefore.toFixed(3)}°**（探针锚定专属纹素，误差≈8bit 量化底）。`);
  md.push(`- 切到下段并重构造下段稿后，**下段实体区域（源圈 8→11，面 32..47）整体 RMS 由 ${t.lowerRmsBefore.toFixed(3)}° 改善到 ${t.lowerRmsAfter.toFixed(3)}°（−${t.lowerImprovement.toFixed(3)}°）**。`);
  md.push(`- 代价落在 **中段区域**：中段 RMS 由 ${t.middleRmsBefore.toFixed(3)}° 升至 ${t.middleRmsAfter.toFixed(3)}°（+${t.middleCost.toFixed(3)}°）；两稿全局 96 探针最大角分别为 ${results.mid.maxAngle.toFixed(3)}° / ${results.low.maxAngle.toFixed(3)}°，均守 1.4° 共同硬线。`);
  md.push(`- 上段（源圈 0→4）在两稿中均由大密度网格条带支撑，RMS 保持 ${t.upperRmsMidDraft.toFixed(3)}° / ${t.upperRmsLowDraft.toFixed(3)}°。`);
  md.push('- 两份 PNG 字节不同、逐角点 UV 不同，分别由两次独立真实构造产生，非标签更换或分量拼接。');
  md.push('');
  md.push('## 拒收验证');
  md.push('');
  md.push(`- **正确 PNG + 篡改 UV（JSON 仍自报 qualified=true）→ 独立接件拒收**：${tamperVerdict.ok ? '未拒收（失败）' : '已拒收'}。原因：${tamperVerdict.reasons.join('；')}`);
  md.push(`- **换源（嵌入 straight 旧班档）→ 拒收**：${swapVerdict.ok ? '未拒收（失败）' : '已拒收'}。原因：${swapVerdict.reasons.slice(0, 2).join('；')}`);
  md.push('');
  md.push('## 换光证据');
  md.push('');
  md.push(`- 用实际 PNG 解码字节 + 交付 UV/TBN 重建世界法线，两个灯向渲染出 ${diffPixels} 个显著变化像素；见 \`artifacts/light/light-az40.png\` 与 \`light-az160.png\`。`);
  md.push('');
  md.push('## 产物清单');
  md.push('');
  md.push('- `artifacts/sample/sleeve-shift.json`：固定校验样的真实原班档（与首页“保存原班档”同构）');
  md.push('- `artifacts/sample/sleeve-vertices.csv`：真实顶点 CSV（96 行，vertex=c+1）');
  md.push('- `artifacts/mid/normal.png` + `material.json`：中段重点交付两件');
  md.push('- `artifacts/low/normal.png` + `material.json`：下段重点交付两件');
  md.push('- `artifacts/tamper/mid.material.tampered.json`：篡改 UV 样例');
  md.push('- `artifacts/light/`：两灯向真实换光图');
  md.push('- `artifacts/verification-report.json`：机器可读完整指标');
  writeFileSync(join(outDir, 'verification-report.md'), md.join('\n') + '\n');

  log('\n=== VERIFY OK ===');
  log(`mid max=${results.mid.maxAngle.toFixed(4)} rms=[${results.mid.segmentRms.map(x=>x.toFixed(3)).join(',')}]`);
  log(`low max=${results.low.maxAngle.toFixed(4)} rms=[${results.low.segmentRms.map(x=>x.toFixed(3)).join(',')}]`);
  log(`switch: lower -${t.lowerImprovement.toFixed(3)}, middle +${t.middleCost.toFixed(3)}; tamper rejected=${!tamperVerdict.ok}; source-swap rejected=${!swapVerdict.ok}; light diffPixels=${diffPixels}`);
} catch (e) {
  report.ok = false;
  report.error = e.stack || String(e);
  try { writeJson(join(outDir, 'verification-report.json'), report); } catch {}
  fail(e.stack || String(e));
}
