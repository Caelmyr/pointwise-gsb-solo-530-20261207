// 浏览器 UI 小工具：下载、几何适配、层资格 CSV。
export function downloadBytes(name, data, mime) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const address = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = address; anchor.download = name;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(address), 7000);
}
export const downloadText = (name, text, mime = 'application/json') =>
  downloadBytes(name, new Blob([text], { type: mime }), mime);

// 完整构造 r -> 预览几何
export function pieceGeom(r) {
  return {
    vertices: r.model.vertices,
    faces: r.model.faces,
    supports: r.chosen.map(c => ({ vertices: c.prism.vertices, faces: c.prism.prismFaces })),
  };
}
// 实体载荷 -> 预览几何（收件页用）
export function entityGeom(entity) {
  return {
    vertices: entity.model.vertices,
    faces: entity.model.faces,
    supports: (entity.support?.components ?? []).map(c => ({ vertices: c.vertices, faces: c.faces })),
  };
}

export function layerQualificationCSV(r) {
  const head = ['layer', 'z', 'model_cells', 'support_cells', 'total_cells', 'unsupported_count', 'unsupported_cells'];
  const rows = r.report.layers.map(l => {
    const bad = r.report.unsupported.filter(u => u.k === l.k)
      .map(u => `${u.i},${u.j},${u.material}`).join('|');
    return [l.k, l.z.toFixed(6), l.modelCount, l.supportCount, l.totalCount,
      r.report.unsupported.filter(u => u.k === l.k).length, bad];
  });
  return [head, ...rows].map(row => row.map(v => {
    const s = String(v ?? '');
    return /[",\n|]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n') + '\n';
}

export const fmt = (x, d = 4) => (Number.isFinite(x) ? Number(x).toFixed(d) : String(x));
