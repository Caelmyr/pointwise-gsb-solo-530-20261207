# Sleeve Rig · 蒙皮工位（含低模法线材质审样）

原生 HTML / CSS / JavaScript + 浏览器 API，无框架、无生产库、无 CDN、无构建、无业务后端。

## 运行

```bash
python3 -m http.server 8000
# 浏览器打开 http://127.0.0.1:8000/index.html
```

原快测（在项目根）：

```bash
node --test --test-reporter=tap tests/root.test.mjs   # 37 项全过（原 30 + 审样 7）
```

## 普通首页新增：低模法线材质审样（index.html 底部新区块）

在原普通页完成既有流程：选「班用轴套」→「上新衣」→ 按原角档逐骨实锁
`[0,45,90,135,180]`（五骨实锁、线性混皮、工单、独立圈检、PNG/CSV、旧班档全部保留）。
新区块直接使用普通页当前这件源，不需要额外宿主文件：

- 三选一重点整段：上段（低模面 0–15 / 源圈 0→4）、中段（16–31 / 4→8，默认）、下段（32–47 / 8→11）。
- 可设共同像素上限（固定校验样 256）与全局角线（固定校验样 1.4°）；改条件须重新构造，
  新稿不合格时保留上一合格件与画面。
- 软件自动构造逐角点 UV、采样分配、贴图尺寸（边长 2..64 整数）与实际 RGBA8 切线法线 PNG：
  重点段 16 面采用探针锚定 UV（两固定重心探针落在整数像素中心，误差只剩 8bit 量化底），
  其余两段用真实管状网格条带并按实际字节复算分配密度；每稿都经过
  Canvas 编码 PNG → 解码回读 → 96 探针双线性复算后才采用。
- 显示实际纹理像素/覆盖像素、全局 96 探针最大角、三个整段各自 32 探针 RMS 与本次重点；
  并给出同像素、同全局硬线下的真实反向损益对照（中段↔下段切换各有两份独立 PNG+UV）。
- UV 展开审样图用实际 PNG/UV/TBN 重建世界法线，拖动灯向即改变真实换光像素，可下载同一画布 PNG；
  彩色 UV 线/探针仅为标注。
- 「保存普通工程」导出含真实原班档、重点、硬限、灯向、上一实际交付 PNG(dataURL) 与 UV 的工程；
  390px 全新页面重开（localStorage 冷开或打开工程）一律依据真实文件重新复算，不信任自报 passed。

## 独立两文件接件页：review.html

全新页面、无生产端状态，只选两件：实际法线 `normal.png` + `material.json`。
页面从 JSON 内嵌的真实原班档重放五骨锁姿、重建 12×8 高模与保留圈
（源第 0/4/8/11 圈的 32 个原位置、48 稳定面），核对来源指纹与低模位置，
解码实际 PNG 字节，按交付逐角点 UV 与当地 TBN 重算 96 探针和三段 RMS，独立收/拒。
接收像素线/角度线页面可设；缺 PNG、换源、低模位置/UV 被改、坏 UV、超线均拒收并保留上一合格件画面。
页内「正确 PNG + 改变 UV（仍自报 passed）」篡改自检按钮可现场验证拒收。

## 几何与资格契约（src/normalcraft.mjs）

- 高模：原 12 圈×8 点；`a=8r+c,b=8r+(c+1)%8,z=8(r+1)+c,w=8(r+1)+(c+1)%8`，
  稳定面 `16r+2c=[a,b,z]`、下一面 `[b,w,z]`，r=0..10 共 176 面；CSV 的 vertex 字段为 c+1。
- 低模：保留源第 0/4/8/11 圈 32 个原位置，同公式在四圈间构造 48 面，稳定面号 0..47。
- 顶点法线：累加相邻有向面未归一叉积（面积加权）后归一；零面积/无法归一刻意抛错并拒绝当前稿。
- 96 探针：每低模面固定重心 `(.2,.35,.45)` 与 `(.6,.25,.15)`（按该面三顶点顺序）。
  参考法线 = 探针世界点穷举 176 高模面的欧氏最近点（含面内/边/顶点；d² 差 ≤1e-13 取最小稳定面号）
  处三源顶点面积加权法线按重心混合再归一；绝不使用低模几何法线或沿低模法线的射线命中。
- TBN：N 为低模三顶点法线按采样重心插值归一；T 由真实位置与逐角点 UV 导数求并对 N 正交归一；
  `B=sign(UV行列式)·cross(N,T)`；编码 `floor(127.5·(c+1)+.5)`、alpha=255，无 sRGB/gamma。
- 资格只走实际解码字节：探针 UV→`(u·(W-1),v·(H-1))`，四邻点夹回整图边缘，
  双线性混合 RGB 字节后 `b/127.5-1`，经当地 TBN 还原世界单位法线，与独立参考算夹角。
  全局线约束 96 探针最大角；重点指标为该段 32 探针夹角 RMS。

## 可复查产物（artifacts/）

- `sample/sleeve-shift.json`：固定校验样真实原班档（work · SR-SOLO5306 · [0,45,90,135,180] · 费 6/6）。
- `sample/sleeve-vertices.csv`：96 行真实顶点 CSV。
- `mid/normal.png` + `mid/material.json`：中段重点交付（7×34，覆盖 158 px；全局最大 1.304°；中段 RMS 0.196°）。
- `low/normal.png` + `low/material.json`：下段重点交付（同几何同成本；全局最大 1.357°；下段 RMS 0.219°）。
  切换中段→下段：下段 RMS 0.363°→0.219°（改善 0.144°），中段 0.196°→0.687°（代价 +0.491°）。
- `tamper/mid.material.tampered.json`：改 UV 且自报 passed 的篡改样例。
- `light/`：两灯向真实换光图（127 个显著变化像素）。
- `verification-report.md` / `.json`：构建、磁盘回读、独立接件、篡改/换源拒收、换光证据的完整报告。
- `e2e/`：Playwright 真机浏览器脚本产物（390px 截图、浏览器下载的 mid/low 两件、工程文件、`e2e-report.json`）。

重新生成 Node 侧产物与报告：

```bash
node tools/verify-normalcraft.mjs            # 全量布局枚举（约 10 秒）
node tools/verify-normalcraft.mjs --quick    # 浏览器同款精选布局
```

浏览器端到端（需要本机有 Chromium 与 Playwright driver；脚本默认使用环境内自带路径，
可用 `CHROME_BIN` / `PW_DRIVER` / `BASE_URL` 覆盖）：

```bash
python3 -m http.server 8000 &
node tools/e2e-browser.mjs
```

## 模块地图

- `src/stock.mjs` / `src/mesh.mjs` / `src/journal.mjs` / `src/orders.mjs` / `src/receiver.mjs` / `src/archive.mjs`：原业务（未改契约）。
- `src/normalcraft.mjs`：几何拓扑、面积加权法线、最近点参考、UV/TBN、编解码、UV 构造与搜索、字节复算资格。
- `src/material-doc.mjs`：交付 JSON / 工程文档（内嵌原班档，不含法线数组或缓存）。
- `src/receive-material.mjs`：独立两文件接件复算（页面与 Node 工具共用）。
- `src/uv-preview.mjs`：UV 换光审样画布与指标表。
- `src/normal-station.mjs`：首页审样区块控制器。
- `src/review-page.mjs`：独立接件页控制器。
- `src/pngcodec.mjs`：Node 侧零依赖 RGBA8 PNG 编解码（仅测试/构建工具用；浏览器走 Canvas）。
- `tools/verify-normalcraft.mjs`、`tools/e2e-browser.mjs`：可复查构建与 E2E。
