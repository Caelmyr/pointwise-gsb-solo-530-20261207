// 独立两文件接件的共享复算逻辑：浏览器 review.html 与 Node 校验工具/测试共用。
// 不信任来件自报 passed / 误差 / 缓存法线；只认嵌入的真实原班档、实际 PNG 解码字节与交付 UV。

import { restore } from './archive.mjs';
import { seal } from './journal.mjs';
import {
  FORMAT, buildCanonicalSource, evaluateDelivery, LP_KEEP_RINGS,
} from './normalcraft.mjs';

const closeNum = (a, b, tol = 1e-9) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;

// doc：材质 JSON；png：{width,height,rgba}（rgba 为实际 PNG 解码字节）；lines：{pixelCap,angleLimit}
export function receiveMaterialDocument(doc, png, lines = {}) {
  const reasons = [];
  if (!doc || typeof doc !== 'object') return { ok: false, reasons: ['材质 JSON 无法解析'], ev: null, src: null };
  if (doc.format !== FORMAT) reasons.push(`JSON format 不是 ${FORMAT}（得到 ${doc.format}）`);
  if (!doc.source || !doc.source.archive) reasons.push('JSON 缺少可复建源的真实原班档 source.archive');
  if (!doc.uv || !Array.isArray(doc.uv) || doc.uv.length !== 48) reasons.push('JSON 缺少 48 个低模面的逐角点 UV');
  if (!doc.texture || !Number.isInteger(doc.texture.width) || !Number.isInteger(doc.texture.height)) {
    reasons.push('JSON 缺少 texture.width/height');
  }
  if (!png || !(png.rgba instanceof Uint8Array || png.rgba instanceof Uint8ClampedArray)) {
    reasons.push('缺少实际 PNG 解码字节');
  }
  if (reasons.length) return { ok: false, reasons, ev: null, src: null };

  // 1) 按原班档重新校验来源（restore 会重放五骨实锁与费账，篡改即抛）。
  let restored;
  try {
    restored = restore(doc.source.archive);
  } catch (e) {
    return { ok: false, reasons: [`原班档复建失败：${e.message}`], ev: null, src: null };
  }
  const session = restored.session;
  if (doc.source.angles && doc.source.angles.some((v, i) => v !== session.angles[i])) {
    reasons.push('JSON 锁姿角档与原班档重放结果不一致（换源）');
  }
  const expectedSeal = seal(session);
  if (doc.source.seal && doc.source.seal !== expectedSeal) {
    reasons.push(`来源原封不符：JSON 自报 ${doc.source.seal}，原班档实算 ${expectedSeal}`);
  }

  // 2) 由原班档重建规范高/低模，并核对 JSON 记录的低模位置就是源第 0/4/8/11 圈原位置。
  let src;
  try { src = buildCanonicalSource(session.angles); }
  catch (e) {
    return { ok: false, reasons: [`源几何重建被拒绝：${e.message}`], ev: null, src: null };
  }
  if (doc.source.fingerprint && doc.source.fingerprint !== src.fingerprint) {
    reasons.push('源高模指纹不符（来源几何被替换）');
  }
  const low = doc.low || {};
  if (!Array.isArray(low.vertices) || low.vertices.length !== 32) {
    reasons.push('JSON 缺少 32 个低模位置');
  } else {
    let maxDiff = 0;
    for (let i = 0; i < 32; i += 1) {
      for (let k = 0; k < 3; k += 1) {
        const a = low.vertices[i]?.[k];
        const b = src.lp[i][k];
        if (!closeNum(a, b, 1e-9)) maxDiff = Math.max(maxDiff, Math.abs((a ?? NaN) - b));
      }
    }
    if (maxDiff > 1e-9) reasons.push(`低模位置与源保留圈不符（最大差 ${maxDiff.toExponential(2)}，疑似换低模）`);
  }
  if (Array.isArray(low.faces) && low.faces.length === 48) {
    for (let fid = 0; fid < 48; fid += 1) {
      const want = src.lpFaces[fid];
      const got = low.faces[fid];
      if (!Array.isArray(got) || got.some((v, i) => v !== want[i])) {
        reasons.push(`低模稳定面 ${fid} 连接公式不符`);
        break;
      }
    }
  } else {
    reasons.push('JSON 缺少 48 个稳定低模面');
  }
  if (Array.isArray(low.keepRings) && low.keepRings.join(',') !== LP_KEEP_RINGS.join(',')) {
    reasons.push('低模保留圈不是源第 0、4、8、11 圈');
  }

  // 3) PNG 实际解码尺寸必须与 JSON 声明一致。
  if (png.width !== doc.texture.width || png.height !== doc.texture.height) {
    reasons.push(`PNG 实际尺寸 ${png.width}×${png.height} 与 JSON ${doc.texture.width}×${doc.texture.height} 不符`);
  }
  const expectedBytes = doc.texture.width * doc.texture.height * 4;
  if (png.rgba.length < expectedBytes) reasons.push('PNG 解码字节长度不足');

  const pixelCap = Number(lines.pixelCap ?? doc.limits?.pixelCap ?? 256);
  const angleLimit = Number(lines.angleLimit ?? doc.limits?.angleLimit ?? 1.4);

  // 4) 唯一资格路径：实际字节 + 交付 UV 的 96 探针复算。
  const ev = evaluateDelivery(
    src,
    { w: doc.texture.width, h: doc.texture.height, rgba: png.rgba, uv: doc.uv },
    { pixelCap, angleLimit },
  );
  if (!ev.ok) reasons.push(...ev.reasons);

  const focus = Number.isInteger(doc.focus) ? doc.focus : 1;
  const focusRms = ev.segmentRms[focus];
  return {
    ok: reasons.length === 0,
    reasons,
    ev,
    src,
    seal: expectedSeal,
    focus,
    lines: { pixelCap, angleLimit },
    selfReportIgnored: doc.construction?.selfReport ?? null,
  };
}

// 浏览器：把 PNG File/Blob 解码为实际 RGBA8 字节（经 createImageBitmap + canvas 回读）。
export async function decodePngFile(file) {
  const bitmap = await createImageBitmap(file);
  const width = bitmap.width;
  const height = bitmap.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, width, height).data;
  bitmap.close?.();
  return { width, height, rgba: data };
}
