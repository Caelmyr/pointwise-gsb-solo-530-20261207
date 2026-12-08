// 无依赖 RGBA8 PNG 编码器（zlib stored 块 + CRC32），浏览器与 node 通用。
// 分材图严格来自实际分层格归属，不做源面着色截图。

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(typeBytes, 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concat(parts) {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

// 生成 zlib 包装的 deflate stored 流（不压缩，合法且确定性）。
function zlibStored(raw) {
  const blocks = [];
  blocks.push(new Uint8Array([0x78, 0x01])); // zlib 头（默认压缩策略、最快）
  let off = 0;
  do {
    const len = Math.min(65535, raw.length - off);
    const last = off + len >= raw.length ? 1 : 0;
    const hdr = new Uint8Array(5);
    hdr[0] = last; // BFINAL + BTYPE=00
    hdr[1] = len & 0xff; hdr[2] = (len >>> 8) & 0xff;
    hdr[3] = (~len) & 0xff; hdr[4] = ((~len) >>> 8) & 0xff;
    blocks.push(hdr);
    blocks.push(raw.subarray(off, off + len));
    off += len;
  } while (off < raw.length);
  // Adler-32
  let a = 1, b = 0;
  for (let i = 0; i < raw.length; i++) { a = (a + raw[i]) % 65521; b = (b + a) % 65521; }
  const ad = new Uint8Array(4);
  const dv = new DataView(ad.buffer);
  dv.setUint32(0, ((b << 16) | a) >>> 0);
  blocks.push(ad);
  return concat(blocks);
}

function textChunk(keyword, value) {
  const body = new TextEncoder().encode(`${keyword}\0${value}`);
  return chunk('tEXt', body);
}

export const MATERIAL_COLORS = {
  background: [244, 247, 244, 255],
  model: [31, 95, 120, 255],     // 真模型：深青蓝
  support: [196, 116, 38, 255],  // 牺牲材：赭橙
  empty: [244, 247, 244, 255],
};

// layer: { k,z, modelCells:[keys], supportCells:[keys] }（keys "i,j"）
// ticket: 当前工单；meta 额外元数据。返回 { bytes:Uint8Array, width, height, iMin,... }
export function renderLayerPNG(layer, ticket, meta = {}) {
  const modelKeys = new Set(layer.modelCells);
  const supportKeys = new Set(layer.supportCells);
  let iMin = Infinity, iMax = -Infinity, jMin = Infinity, jMax = -Infinity;
  const eat = key => {
    const [i, j] = key.split(',').map(Number);
    iMin = Math.min(iMin, i); iMax = Math.max(iMax, i);
    jMin = Math.min(jMin, j); jMax = Math.max(jMax, j);
  };
  modelKeys.forEach(eat); supportKeys.forEach(eat);
  if (!Number.isFinite(iMin)) { iMin = iMax = 0; jMin = jMax = 0; }
  // 四周留 1 格空白边，保证界面边界可见。
  iMin -= 1; iMax += 1; jMin -= 1; jMax += 1;
  const width = iMax - iMin + 1;
  const height = jMax - jMin + 1;
  const rgba = new Uint8Array(width * height * 4);
  const setPx = (col, row, c) => {
    const o = (row * width + col) * 4;
    rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = c[3];
  };
  for (let row = 0; row < height; row++) {
    const j = jMax - row; // PNG 行向下，世界 +Y 向上
    for (let col = 0; col < width; col++) {
      const i = iMin + col;
      const key = `${i},${j}`;
      // 模型优先（界面格归模型）；supportKeys 已在评估时删除模型格，这里再防御一次。
      const c = modelKeys.has(key) ? MATERIAL_COLORS.model
        : supportKeys.has(key) ? MATERIAL_COLORS.support : MATERIAL_COLORS.empty;
      setPx(col, row, c);
    }
  }
  // 加每行 filter 字节 0。
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let row = 0; row < height; row++) {
    raw[row * (1 + width * 4)] = 0;
    raw.set(rgba.subarray(row * width * 4, (row + 1) * width * 4), row * (1 + width * 4) + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // color type RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    textChunk('slab-format', 'slab-layer-png/1'),
    textChunk('pitch-mm', String(ticket.pitch)),
    textChunk('layer-height-mm', String(ticket.layer_height)),
    textChunk('lateral-reach-mm', String(ticket.lateral_reach)),
    textChunk('registration-origin', '0,0'),
    textChunk('cell-center-rule', '(i+0.5)*pitch,(j+0.5)*pitch'),
    textChunk('layer-index', String(layer.k)),
    textChunk('layer-center-z-mm', String(layer.z)),
    textChunk('grid-i-range', `${iMin}..${iMax}`),
    textChunk('grid-j-range', `${jMin}..${jMax}`),
    textChunk('model-cells', String(layer.modelCells.length)),
    textChunk('support-cells', String(layer.supportCells.length)),
    ...(meta.seal ? [textChunk('source-seal', meta.seal)] : []),
    ...(meta.theta !== undefined ? [textChunk('place-theta-deg', String(meta.theta))] : []),
    chunk('IDAT', zlibStored(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]);
  return { bytes: png, width, height, iMin, iMax, jMin, jMax };
}

export function pngBlob(bytes) {
  return new Blob([bytes], { type: 'image/png' });
}
