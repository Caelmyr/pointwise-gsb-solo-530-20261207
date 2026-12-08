// 台式双材分层工位工单（slab-device/1）解析与硬校验。
export const TICKET_FORMAT = 'slab-device/1';

export const TICKET_LIMITS = {
  pitch: { min: 0.02, max: 0.1 },
  layer_height: { min: 0.025, max: 0.1 },
  lateral_reach: { min: 0, max: 5 },
  max_height: { min: 0, max: 5, exclusiveMin: true }, // 床高 (0,5]
  max_support_volume: { min: 0, max: 1e9, exclusiveMin: true }, // 正用料限
};

export function validateTicket(raw) {
  const errors = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Error('设备工单必须是 JSON 对象');
  }
  if (raw.format !== TICKET_FORMAT) throw Error(`工单 format 必须是 ${TICKET_FORMAT}`);
  const out = { format: TICKET_FORMAT };
  for (const key of ['pitch', 'layer_height', 'lateral_reach', 'max_height', 'max_support_volume']) {
    const v = raw[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push(`${key} 必须是有限数字`);
      continue;
    }
    const lim = TICKET_LIMITS[key];
    if (lim.exclusiveMin ? v <= lim.min : v < lim.min) {
      errors.push(`${key}=${v} 越界（${lim.exclusiveMin ? '>' : '≥'} ${lim.min}）`);
      continue;
    }
    if (v > lim.max) { errors.push(`${key}=${v} 越界（≤ ${lim.max}）`); continue; }
    out[key] = v;
  }
  if (errors.length) throw Error('非法设备工单：' + errors.join('；'));
  if (out.lateral_reach / out.pitch > 6 + 1e-12) {
    throw Error(`reach/pitch=${(out.lateral_reach / out.pitch).toFixed(4)} > 6，工单非法`);
  }
  // 额外的工程合理性：层厚不能比格距大得离谱（不属硬规则，仅在极端时提示由资格计算处理）。
  return out;
}

export const DEFAULT_TICKET = Object.freeze({
  format: TICKET_FORMAT,
  pitch: 0.025,
  layer_height: 0.05,
  lateral_reach: 0.075,
  max_height: 3.6,
  max_support_volume: 1,
});

export function parseTicketText(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { throw Error('工单 JSON 解析失败：' + e.message); }
  return validateTicket(raw);
}

// 层片数：k=0 .. ceil(实体最大高度/层厚)-1。
export function layerCount(height, layerHeight) {
  return Math.max(1, Math.ceil(height / layerHeight - 1e-12));
}
export function layerZ(k, layerHeight) {
  return (k + 0.5) * layerHeight;
}
