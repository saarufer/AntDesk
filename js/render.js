/* render.js — 地形离屏缓存 + 光照 + 摄像机 + 实体绘制 */
(function(){
'use strict';
var A = window.AntSim, T = A.T, ST = A.ST;
var TAU = Math.PI * 2;

// tts = 地形离屏缓存里每格多少像素。默认视图是缩小显示（等于超采样），
// 所以远看干净、凑近放大也不会立刻糊成色块。
A.Render = function(sim, canvas, tts){
  this.sim = sim; this.tts = tts || 8;
  this.cv = canvas;
  this.ctx = canvas.getContext('2d');
  var g = sim.grid;

  this.terrain = document.createElement('canvas');
  this.terrain.width = g.w * this.tts; this.terrain.height = g.h * this.tts;
  this.tctx = this.terrain.getContext('2d');

  this.pcv = document.createElement('canvas');
  this.pcv.width = g.w; this.pcv.height = g.h;
  this.pctx = this.pcv.getContext('2d');
  this.pimg = this.pctx.createImageData(g.w, g.h);

  // 背景合成缓存：天空 + 地形 + 地表装饰。镜头和地形都没变的话不用每帧重采样，
  // 每帧只做一次 1:1 的 blit，比缩放重采样便宜得多。
  this.bg = document.createElement('canvas');
  this.bg.width = canvas.width; this.bg.height = canvas.height;
  this.bgctx = this.bg.getContext('2d');
  this.terrainVer = 0;
  this._bgKey = '';

  this.lightCache = new Uint8Array(g.w * g.h);
  this.frame = 0;
  this.showPhero = false;

  this.cam = { x: g.w / 2, y: g.h / 2, zoom: 5 };
  this.parts = [];
  this.fit();
  this.buildSky();
  this.buildDecor();
};

// ---------- 摄像机 ----------
A.Render.prototype.fit = function(){
  var g = this.sim.grid;
  this.cam.zoom = Math.min(this.cv.width / g.w, this.cv.height / g.h);
  this.cam.x = g.w / 2; this.cam.y = g.h / 2;
};

A.Render.prototype.minZoom = function(){
  var g = this.sim.grid;
  return Math.min(this.cv.width / g.w, this.cv.height / g.h);
};

A.Render.prototype.clampCam = function(){
  var g = this.sim.grid, z = this.cam.zoom;
  var hw = this.cv.width / (2 * z), hh = this.cv.height / (2 * z);
  this.cam.x = (hw * 2 >= g.w) ? g.w / 2 : Math.max(hw, Math.min(g.w - hw, this.cam.x));
  this.cam.y = (hh * 2 >= g.h) ? g.h / 2 : Math.max(hh, Math.min(g.h - hh, this.cam.y));
};

A.Render.prototype.view = function(){
  var z = this.cam.zoom;
  return { x0: this.cam.x - this.cv.width / (2 * z),
           y0: this.cam.y - this.cv.height / (2 * z),
           w: this.cv.width / z, h: this.cv.height / z, z: z };
};

// 画布像素 → 世界格坐标
A.Render.prototype.toWorld = function(px, py){
  var v = this.view();
  return { x: v.x0 + px / v.z, y: v.y0 + py / v.z };
};

// 以某个画布像素为锚点缩放（滚轮缩放时光标下的位置保持不动）
A.Render.prototype.zoomAt = function(px, py, factor){
  var before = this.toWorld(px, py);
  var z = this.cam.zoom * factor;
  var lo = this.minZoom();
  this.cam.zoom = Math.max(lo, Math.min(28, z));
  var after = this.toWorld(px, py);
  this.cam.x += before.x - after.x;
  this.cam.y += before.y - after.y;
  this.clampCam();
};

A.Render.prototype.pan = function(dxPx, dyPx){
  this.cam.x -= dxPx / this.cam.zoom;
  this.cam.y -= dyPx / this.cam.zoom;
  this.clampCam();
};

// ---------- 光照 ----------
// 洞口最亮，沿隧道往深处衰减。实心土和空腔用两个不同的下限——
// 土压太暗蚁巢的剪影就没了，而空腔越黑越有"深处看不见"的感觉。
A.Render.prototype.LIGHT_SOLID_MIN = 0.63;
A.Render.prototype.LIGHT_AIR_MIN = 0.40;
A.Render.prototype.LIGHT_RANGE = 55;

// ---------- 天空（固定白天，不做昼夜循环）----------
var SKY_DAY = { top: [62, 108, 168], bot: [150, 178, 203], dark: 0 };
function rgbs(c){ return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; }
A.Render.prototype.skyNow = function(){ return SKY_DAY; };

// ---------- 地表装饰：草丛和碎石，让地平线不是一条光秃秃的线 ----------
A.Render.prototype.buildDecor = function(){
  var g = this.sim.grid;
  this.decor = [];
  this.surfAvg = 0;
  for (var x = 3; x < g.w - 3; x++){
    this.surfAvg += g.surface[x];
    var n = g.tint[g.idx(x, 1)];
    if (n % 6 === 0) this.decor.push({ x: x + 0.5, y: g.surface[x], t: 0, s: 0.5 + (n % 9) / 12, seed: n });
    else if (n % 13 === 0) this.decor.push({ x: x + 0.5, y: g.surface[x], t: 1, s: 0.4 + (n % 5) / 9, seed: n });
  }
  this.surfAvg /= (g.w - 6);
};

A.Render.prototype.buildSky = function(){
  var g = this.sim.grid, h = g.h;
  this.sky = new Array(h);
  for (var y = 0; y < h; y++){
    var t = Math.min(1, y / (h * 0.30));
    this.sky[y] = [Math.round(24 + 42 * t), Math.round(34 + 44 * t), Math.round(52 + 42 * t)];
  }
};

A.Render.prototype.lightAt = function(x, y){
  var sim = this.sim, g = sim.grid;
  if (y <= g.surface[x] + 1) return 1;
  var d = sim.fExit.at(x, y), j, best = -1;
  var solid = (d < 0);
  if (solid){
    j = sim.fExit.at(x, y - 1); if (j >= 0 && (best < 0 || j < best)) best = j;
    j = sim.fExit.at(x, y + 1); if (j >= 0 && (best < 0 || j < best)) best = j;
    j = sim.fExit.at(x - 1, y); if (j >= 0 && (best < 0 || j < best)) best = j;
    j = sim.fExit.at(x + 1, y); if (j >= 0 && (best < 0 || j < best)) best = j;
    d = (best < 0) ? 1e9 : best + 7;
  }
  var t = d / this.LIGHT_RANGE;
  if (t > 1) t = 1;
  var floor = solid ? this.LIGHT_SOLID_MIN : this.LIGHT_AIR_MIN;
  return 1 - (1 - floor) * t;
};

A.Render.prototype.tileRGB = function(x, y, t){
  var g = this.sim.grid, i = g.idx(x, y);
  var n = (g.tint[i] - 128) / 128;
  var r, gg, b, depth;
  switch (t){
    case T.SKY: { var s = this.sky[y]; return [s[0], s[1], s[2]]; }
    case T.SOIL: {
      depth = Math.min(1, (y - g.surface[x]) / (g.h * 0.75));
      if (y - g.surface[x] < 2){ r = 104; gg = 100; b = 52; }
      else { r = 134 - 22 * depth; gg = 95 - 16 * depth; b = 62 - 10 * depth; }
      r += n * 11; gg += n * 9; b += n * 7;
      break;
    }
    case T.TUNNEL: r = 48 + n * 7; gg = 32 + n * 5; b = 21 + n * 4; break;
    case T.STONE:  r = 108 + n * 16; gg = 104 + n * 15; b = 100 + n * 14; break;
    case T.FOOD:   r = 152 + n * 18; gg = 198 + n * 16; b = 76 + n * 20; break;
    case T.STORE:  r = 220 + n * 14; gg = 154 + n * 16; b = 58 + n * 16; break;
    case T.SEED:   r = 176 + n * 16; gg = 168 + n * 14; b = 116 + n * 14; break;   // 生种子：偏灰的麦色
    default: r = 255; gg = 255; b = 255;
  }
  var L = this.lightAt(x, y);
  // 食物和储粮是"内容"不是背景，压暗到一半就够了，否则粮仓在深处完全看不见
  if (t === T.FOOD || t === T.STORE || t === T.SEED) L = 0.58 + 0.42 * L;
  // 地下的光偏暖（洞里是土反射的琥珀色），地表保持中性
  var warm = (t === T.TUNNEL || t === T.STORE || t === T.SEED) ? 1.14 : 1.04;
  var cool = (t === T.TUNNEL || t === T.STORE || t === T.SEED) ? 0.80 : 0.90;
  r = r * L * warm; gg = gg * L; b = b * L * cool;
  return [r > 255 ? 255 : r | 0, gg > 255 ? 255 : gg | 0, b > 255 ? 255 : b | 0];
};

function css(c, k){
  var r = c[0] * k, g = c[1] * k, b = c[2] * k;
  return 'rgb(' + (r > 255 ? 255 : r | 0) + ',' + (g > 255 ? 255 : g | 0) + ',' + (b > 255 ? 255 : b | 0) + ')';
}

// 画一格：底色 + 边缘光。光从上方来，所以空腔的"地板"上沿受光、"天花板"下沿背光。
A.Render.prototype.paintTile = function(c, x, y){
  var g = this.sim.grid, ts = this.tts, i = g.idx(x, y), t = g.cells[i];
  var px = x * ts, py = y * ts, e = Math.max(1, ts >> 3);
  if (t === T.SKY){ c.clearRect(px, py, ts, ts); return; }   // 天空留透明，实时画
  var col = this.tileRGB(x, y, t);
  c.fillStyle = 'rgb(' + col[0] + ',' + col[1] + ',' + col[2] + ')';
  c.fillRect(px, py, ts, ts);

  if (t === T.SOIL || t === T.STONE){
    // 亚格颗粒：每格撒几粒明暗颗粒，放大之后才不是一片死板的色块。
    // 位置由该格固定的噪声散列出来，所以不会逐帧闪烁。
    var rnd = (g.tint[i] * 2654435761) >>> 0;
    var span = ts - 2;
    for (var k = 0; k < 3; k++){
      rnd = (rnd * 1664525 + 1013904223) >>> 0; var gx = px + (rnd >>> 24) % span;
      rnd = (rnd * 1664525 + 1013904223) >>> 0; var gy = py + (rnd >>> 24) % span;
      c.fillStyle = css(col, (k & 1) ? 0.84 : 1.16);
      c.fillRect(gx, gy, 2, 2);
    }
    if (t === T.STONE && g.get(x, y - 1) !== T.STONE){     // 只有石块顶面才受光
      c.fillStyle = css(col, 1.34);
      c.fillRect(px, py + e, ts, e);
    }
    if (g.passable(x, y - 1)){ c.fillStyle = css(col, 1.7); c.fillRect(px, py, ts, e); }
    if (g.passable(x, y + 1)){ c.fillStyle = css(col, 0.38); c.fillRect(px, py + ts - e, ts, e); }
    if (g.passable(x - 1, y)){ c.fillStyle = css(col, 0.72); c.fillRect(px, py, e, ts); }
    if (g.passable(x + 1, y)){ c.fillStyle = css(col, 0.72); c.fillRect(px + ts - e, py, e, ts); }
  } else if (t === T.FOOD || t === T.STORE || t === T.SEED){
    var r2 = (g.tint[i] * 40503) >>> 0;
    for (var m = 0; m < 2; m++){
      r2 = (r2 * 1664525 + 1013904223) >>> 0; var fx = px + (r2 >>> 24) % (ts - 2);
      r2 = (r2 * 1664525 + 1013904223) >>> 0; var fy = py + (r2 >>> 24) % (ts - 2);
      c.fillStyle = css(col, m ? 0.82 : 1.18);
      c.fillRect(fx, fy, 2, 2);
    }
    if (g.get(x, y - 1) !== t){ c.fillStyle = css(col, 1.32); c.fillRect(px, py, ts, e); }
  }
};

A.Render.prototype.paintTerrain = function(){
  var g = this.sim.grid, c = this.tctx, x, y, i;
  if (g.fullRedraw){
    for (y = 0; y < g.h; y++)
      for (x = 0; x < g.w; x++){
        this.paintTile(c, x, y);
        this.lightCache[g.idx(x, y)] = (this.lightAt(x, y) * 24) | 0;
      }
    g.fullRedraw = false;
    g.dirty.length = 0; g.dirtyFlag.fill(0);
    return;
  }
  var d = g.dirty;
  for (var k = 0; k < d.length; k++){
    i = d[k];
    g.dirtyFlag[i] = 0;
    x = i % g.w; y = (i / g.w) | 0;
    this.paintTile(c, x, y);
    // 改一格会影响相邻格的边缘光，顺手重画四邻
    if (y > 0) this.paintTile(c, x, y - 1);
    if (y < g.h - 1) this.paintTile(c, x, y + 1);
    if (x > 0) this.paintTile(c, x - 1, y);
    if (x < g.w - 1) this.paintTile(c, x + 1, y);
  }
  d.length = 0;
};

// 挖出新隧道后光会跟着变。全图重画太贵，所以只把"亮度真的变了"的格子标脏。
A.Render.prototype.syncLight = function(){
  var g = this.sim.grid, lc = this.lightCache;
  for (var y = 0; y < g.h; y++){
    var row = y * g.w;
    for (var x = 0; x < g.w; x++){
      var i = row + x;
      var q = (this.lightAt(x, y) * 24) | 0;
      if (lc[i] !== q){
        lc[i] = q;
        if (!g.dirtyFlag[i]){ g.dirtyFlag[i] = 1; g.dirty.push(i); }
      }
    }
  }
};

A.Render.prototype.drawPhero = function(v){
  var sim = this.sim, g = sim.grid;
  var food = sim.phero.food, dist = sim.fNest.d;
  var d = this.pimg.data, n = g.w * g.h;
  for (var i = 0; i < n; i++){
    var o = i * 4, f = food[i], dv = dist[i];
    var alpha = 0, gg = 110, b = 70;
    if (f > 0.02){
      var fa = Math.min(1, f / 8);
      gg = (120 + 135 * fa) | 0;
      alpha = (fa * 150) | 0;
    }
    if (dv >= 0 && dv % 16 === 0){
      b = 215;
      if (alpha < 34) alpha = 34;
    }
    d[o] = 40; d[o + 1] = gg; d[o + 2] = b; d[o + 3] = alpha;
  }
  this.pctx.putImageData(this.pimg, 0, 0);
  var c = this.ctx;
  c.imageSmoothingEnabled = false;
  c.globalAlpha = 0.8;
  c.drawImage(this.pcv, v.x0, v.y0, v.w, v.h, 0, 0, this.cv.width, this.cv.height);
  c.globalAlpha = 1;
};

// ---------- 蚂蚁：按大头蚁 Pheidole 的形态画 ----------
// 三个关键特征：
//   1) 二型工蚁——兵蚁(major)有一颗不成比例的大方头，属名"大头蚁"就是这么来的
//   2) 两节腰——Pheidole 属切叶蚁亚科(Myrmicinae)，腰部是 petiole + postpetiole 两个结节
//   3) 蚁后婚飞后脱翅(dealate)，巢里的蚁后没有翅膀，只有翅基残痕和因飞行肌残留而膨大的胸部
// 体色：小工蚁浅琥珀，兵蚁深红棕且头更深，蚁后近栗色
var BODY = {
  minor: { body:'#c9883f', head:'#ae6d29', dark:'#7a4a1e' },
  major: { body:'#9e4726', head:'#712c14', dark:'#54200e' },
  queen: { body:'#8f3a20', head:'#67260f', dark:'#4a1b0c' }
};
var BROOD_COLOR = ['#f4efdd', '#f6e9c4', '#dcc79a'];

// 各体型的比例。坐标是"体轴坐标"：f = 沿体轴向前，t = 向侧面，单位是一个身长档位。
// 兵蚁的头几乎和整个身体一样大，这是 Pheidole 最标志性的地方，别画小了。
var FORM = {
  minor: { scale:1.00,
           headF:0.34, headRx:0.180, headRy:0.155,
           thxRx:0.160, thxRy:0.115,
           petF:-0.20, petR:0.052, postF:-0.30, postR:0.060,
           gasF:-0.56, gasRx:0.265, gasRy:0.200,
           leg:0.30, spread:0.62, mand:0.45, groove:0, scar:0 },
  major: { scale:1.25,
           headF:0.56, headRx:0.400, headRy:0.355,
           thxRx:0.175, thxRy:0.140,
           petF:-0.20, petR:0.055, postF:-0.31, postR:0.064,
           gasF:-0.57, gasRx:0.255, gasRy:0.195,
           leg:0.30, spread:0.60, mand:1.00, groove:1, scar:0 },
  queen: { scale:1.55,
           headF:0.52, headRx:0.200, headRy:0.175,
           thxRx:0.300, thxRy:0.245,
           petF:-0.28, petR:0.072, postF:-0.42, postR:0.082,
           gasF:-0.82, gasRx:0.520, gasRy:0.330,
           leg:0.33, spread:0.66, mand:0.40, groove:0, scar:1 }
};

function ellipse(c, x, y, rx, ry, rot){
  c.beginPath();
  c.ellipse(x, y, rx, ry, rot, 0, TAU);
  c.fill();
}

// 远看：方块就够了，几百只也不卡。兵蚁的"头"块画得更大，缩到最小也认得出。
function antSimple(c, a, sx, sy, z, kind){
  var ca = Math.cos(a.a), sa = Math.sin(a.a), k = z / 4;
  var B = BODY[kind];
  var cBody = B.body, cHead = B.head;
  var hs, gs, off, ts = 0;
  if (kind === 'major'){ hs = 4.6 * k; gs = 3.0 * k; off = 3.8 * k; }
  else if (kind === 'queen'){ hs = 3.0 * k; gs = 5.6 * k; off = 4.8 * k; ts = 3.8 * k; }
  else { hs = 2.4 * k; gs = 2.8 * k; off = 2.6 * k; }
  var ax = sx - ca * off, ay = sy - sa * off;
  if (kind !== 'minor'){
    c.fillStyle = '#2b1a10';
    c.fillRect(sx - hs / 2 - k, sy - hs / 2 - k, hs + 2 * k, hs + 2 * k);
    c.fillRect(ax - gs / 2 - k, ay - gs / 2 - k, gs + 2 * k, gs + 2 * k);
  }
  c.fillStyle = cHead;
  c.fillRect(sx - hs / 2, sy - hs / 2, hs, hs);
  c.fillStyle = cBody;
  if (ts) c.fillRect(sx - ca * off * 0.45 - ts / 2, sy - sa * off * 0.45 - ts / 2, ts, ts);
  c.fillRect(ax - gs / 2, ay - gs / 2, gs, gs);
}

// 凑近看：六条腿 + 膝状触角 + 头/胸/两节腰/腹
function antDetailed(c, a, sx, sy, z, kind){
  // 画的时候用平滑过的朝向。逻辑上的 a 每帧都可能被转向、噪声、贴墙修正拧一下，
  // 直接拿它画，蚂蚁看着就在原地抽。身体转动有惯性，这样才像活的。
  if (a.drawA === undefined) a.drawA = a.a;
  var dA = a.a - a.drawA;
  while (dA > Math.PI) dA -= 6.283185;
  while (dA < -Math.PI) dA += 6.283185;
  a.drawA += dA * 0.16;
  var F = FORM[kind], ang = a.drawA, ca = Math.cos(ang), sa = Math.sin(ang);
  var u = z * F.scale;
  var B = BODY[kind];
  var col = B.body, head = B.head, dark = B.dark;
  var side, L;

  // 体轴坐标 → 屏幕坐标
  function X(f, t){ return sx + (ca * f - sa * t) * u; }
  function Y(f, t){ return sy + (sa * f + ca * t) * u; }

  // 六条腿：三对着生在胸部，左右相位相反（三角步态），相位由实际行进距离驱动
  c.strokeStyle = dark;
  c.lineWidth = Math.max(0.8, u * 0.05);
  c.lineCap = 'round';
  c.beginPath();
  for (side = -1; side <= 1; side += 2){
    for (L = 0; L < 3; L++){
      var bf = 0.12 - L * 0.11;
      var bx = X(bf, side * F.thxRy * 0.7), by = Y(bf, side * F.thxRy * 0.7);
      var ph = Math.sin(a.gait * 5.5 + L * 2.1 + (side > 0 ? 0 : Math.PI)) * 0.28;
      var la = ang + side * (F.spread + L * 0.46) + ph;
      var mx = bx + Math.cos(la) * F.leg * u, my = by + Math.sin(la) * F.leg * u;
      c.moveTo(bx, by);
      c.lineTo(mx, my);
      c.lineTo(mx + Math.cos(la + side * 0.55) * F.leg * 0.72 * u,
               my + Math.sin(la + side * 0.55) * F.leg * 0.72 * u);
    }
  }
  // 膝状触角：柄节从头前侧伸出，再折向前
  for (side = -1; side <= 1; side += 2){
    var af = F.headF + F.headRx * 0.35, at = side * F.headRy * 0.6;
    var ax0 = X(af, at), ay0 = Y(af, at);
    var aa = ang + side * (0.55 + Math.sin(a.gait * 3.1 + side) * 0.12);
    var a1x = ax0 + Math.cos(aa) * 0.26 * u, a1y = ay0 + Math.sin(aa) * 0.26 * u;
    c.moveTo(ax0, ay0);
    c.lineTo(a1x, a1y);
    c.lineTo(a1x + Math.cos(aa - side * 0.85) * 0.22 * u, a1y + Math.sin(aa - side * 0.85) * 0.22 * u);
  }
  c.stroke();

  // 身体：腹 → 后腹柄结 → 腹柄结 → 胸 → 头
  c.fillStyle = col;
  ellipse(c, X(F.gasF, 0),  Y(F.gasF, 0),  F.gasRx * u, F.gasRy * u, ang);
  ellipse(c, X(F.postF, 0), Y(F.postF, 0), F.postR * u, F.postR * u, ang);
  ellipse(c, X(F.petF, 0),  Y(F.petF, 0),  F.petR * u,  F.petR * u,  ang);
  ellipse(c, sx, sy, F.thxRx * u, F.thxRy * u, ang);
  c.fillStyle = head;
  ellipse(c, X(F.headF, 0), Y(F.headF, 0), F.headRx * u, F.headRy * u, ang);

  // 口器：三种体型都画，兵蚁的最粗最长（没有口器的话头就是个圆球，很怪）
  if (F.mand > 0){
    var mk = F.mand;
    c.strokeStyle = '#5a3a18';                      // 固定深褐色，任何背景下都看得清
    c.lineWidth = Math.max(1.0, u * 0.035 * (1 + mk));
    c.lineJoin = 'round';
    c.beginPath();
    for (side = -1; side <= 1; side += 2){
      var b0f = F.headF + F.headRx * 0.55, b0t = side * F.headRy * 0.58;
      var m1f = F.headF + F.headRx * (1.00 + 0.35 * mk), m1t = side * F.headRy * (0.30 + 0.15 * mk);
      var m2f = F.headF + F.headRx * (1.16 + 0.46 * mk), m2t = side * F.headRy * 0.05;
      c.moveTo(X(b0f, b0t), Y(b0f, b0t));
      c.lineTo(X(m1f, m1t), Y(m1f, m1t));
      c.lineTo(X(m2f, m2t), Y(m2f, m2t));
    }
    c.stroke();
  }
  if (F.groove){
    c.strokeStyle = 'rgba(0,0,0,.26)';
    c.lineWidth = Math.max(0.9, u * 0.04);
    c.beginPath();
    c.moveTo(X(F.headF - F.headRx * 0.85, 0), Y(F.headF - F.headRx * 0.85, 0));
    c.lineTo(X(F.headF + F.headRx * 0.35, 0), Y(F.headF + F.headRx * 0.35, 0));
    c.stroke();
  }
  // 蚁后：翅基残痕（婚飞后翅膀脱落留下的疤，不是翅膀）
  if (F.scar){
    c.fillStyle = 'rgba(52,26,14,.8)';
    for (side = -1; side <= 1; side += 2){
      ellipse(c, X(0.06, side * F.thxRy * 0.72), Y(0.06, side * F.thxRy * 0.72),
              u * 0.06, u * 0.032, ang);
    }
  }
  // 复眼
  c.fillStyle = '#1a120c';
  var er = Math.max(0.8, u * (kind === 'major' ? 0.055 : 0.045));
  for (side = -1; side <= 1; side += 2){
    var ef = F.headF + F.headRx * 0.15, et = side * F.headRy * 0.72;
    c.beginPath();
    c.arc(X(ef, et), Y(ef, et), er, 0, TAU);
    c.fill();
  }
}

// ---------- 挖掘土屑 ----------
// 对外暴露：在任意 2D 上下文里画一只蚂蚁（做图标、图例、封面用）
// ant 需要 {a, gait, state, caste}；kind 是 'minor' / 'major' / 'queen'
A.BODY = BODY;          // 暴露体色表，做图标/封面时可以临时改

A.drawAnt = function(c, ant, sx, sy, z, kind){
  antDetailed(c, ant, sx, sy, z, kind);
};

A.Render.prototype.stepParts = function(){
  var sim = this.sim, P = this.parts, i;
  // sim.fx 里是这一帧发生的挖掘点，取出来变成飞溅的土屑
  if (sim.fx && sim.fx.length){
    for (i = 0; i < sim.fx.length && P.length < 260; i++){
      var e = sim.fx[i];
      for (var k = 0; k < 2; k++)
        P.push({ x: e.x, y: e.y,
                 vx: (Math.random() - 0.5) * 0.22,
                 vy: -Math.random() * 0.16,
                 life: 22 + Math.random() * 20 });
    }
    sim.fx.length = 0;
  }
  for (i = P.length - 1; i >= 0; i--){
    var p = P[i];
    p.vy += 0.012;                       // 重力
    p.x += p.vx; p.y += p.vy;
    p.vx *= 0.97;
    if (--p.life <= 0 || !this.sim.grid.passable(p.x | 0, p.y | 0)) P.splice(i, 1);
  }
};

A.Render.prototype.drawDecor = function(c, v, z){
  var g = this.sim.grid, d = this.decor, cw = this.cv.width;
  if (z < 3) return;
  c.lineCap = 'round';
  for (var i = 0; i < d.length; i++){
    var o = d[i];
    var sx = (o.x - v.x0) * z;
    if (sx < -12 || sx > cw + 12) continue;
    if (g.get(o.x | 0, o.y) !== T.SOIL) continue;      // 被挖开或被食物盖住就不画
    var sy = (o.y - v.y0) * z;
    if (o.t === 0){                                    // 草丛
      c.strokeStyle = '#6f8a3a';
      c.lineWidth = Math.max(0.7, z * 0.05);
      c.beginPath();
      for (var k = -1; k <= 1; k++){
        var lean = k * 0.30 + ((o.seed % 7) - 3) * 0.04;
        c.moveTo(sx, sy);
        c.lineTo(sx + lean * z * o.s * 1.4, sy - z * o.s * (1.5 - Math.abs(k) * 0.35));
      }
      c.stroke();
    } else {                                           // 碎石
      c.fillStyle = '#8d8377';
      ellipse(c, sx, sy - z * 0.14, z * 0.20 * o.s, z * 0.13 * o.s, 0);
    }
  }
};

A.Render.prototype.draw = function(){
  var sim = this.sim, c = this.ctx, i;
  var cw = this.cv.width, ch = this.cv.height;

  if ((this.frame++ % 24) === 0 && !sim.grid.fullRedraw) this.syncLight();
  var changed = sim.grid.fullRedraw || sim.grid.dirty.length > 0;
  this.paintTerrain();
  if (changed) this.terrainVer++;

  var v = this.view(), z = v.z, tts = this.tts, g = sim.grid;
  this.stepParts();

  var key = this.terrainVer + ':' + v.x0.toFixed(2) + ':' + v.y0.toFixed(2) + ':' + z.toFixed(3);
  if (key !== this._bgKey){
    this._bgKey = key;
    var bc = this.bgctx;

    // 天空是实时画的（地形缓存里留了透明）
    var sky = this.skyNow();
    var y0 = (0 - v.y0) * z, y1 = (g.h * 0.34 - v.y0) * z;
    if (y1 - y0 < 1) y1 = y0 + 1;
    var grad = bc.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0, rgbs(sky.top));
    grad.addColorStop(1, rgbs(sky.bot));
    bc.fillStyle = grad;
    bc.fillRect(0, 0, cw, ch);

    bc.imageSmoothingEnabled = (z < tts);     // 缩小时插值更干净，放大时保持像素感
    bc.drawImage(this.terrain, v.x0 * tts, v.y0 * tts, v.w * tts, v.h * tts, 0, 0, cw, ch);

    this.drawDecor(bc, v, z);
  }
  c.drawImage(this.bg, 0, 0);

  if (this.showPhero) this.drawPhero(v);

  // 土屑
  if (this.parts.length){
    c.fillStyle = 'rgba(122,88,54,.85)';
    var psz = Math.max(1, z * 0.16);
    for (var pi = 0; pi < this.parts.length; pi++){
      var pp = this.parts[pi];
      var ppx = (pp.x - v.x0) * z, ppy = (pp.y - v.y0) * z;
      if (ppx < -4 || ppy < -4 || ppx > cw + 4 || ppy > ch + 4) continue;
      c.fillRect(ppx, ppy, psz, psz);
    }
  }

  var detailed = z >= 7;
  var pad = 3;

  var brood = sim.colony.brood;
  for (i = 0; i < brood.length; i++){
    var b = brood[i];
    var bx = (b.x - v.x0) * z, by = (b.y - v.y0) * z;
    if (bx < -pad || by < -pad || bx > cw + pad || by > ch + pad) continue;
    c.fillStyle = BROOD_COLOR[b.stage];
    if (detailed){
      // 卵小、幼虫肥、蛹略长——参考里巢室地板上就是成堆的珍珠白
      var rx = (b.stage === 0 ? 0.17 : b.stage === 1 ? 0.30 : 0.28) * z;
      var ry = (b.stage === 0 ? 0.13 : b.stage === 1 ? 0.21 : 0.17) * z;
      ellipse(c, bx, by, rx, ry, b.stage === 2 ? 0.4 : 0);
      if (b.stage !== 0){                       // 高光，读作有体积的软虫
        c.fillStyle = 'rgba(255,255,245,.45)';
        ellipse(c, bx - rx * 0.25, by - ry * 0.35, rx * 0.42, ry * 0.34, 0);
        c.fillStyle = BROOD_COLOR[b.stage];
      }
    } else {
      var s = (b.stage === 0 ? 2 : 3.4) * z / 4;
      c.fillRect(bx - s / 2, by - s / 2, s, s);
    }
  }

  var ants = sim.ants;
  for (i = 0; i < ants.length; i++){
    var a = ants[i];
    var sx = (a.x - v.x0) * z, sy = (a.y - v.y0) * z;
    if (sx < -24 || sy < -24 || sx > cw + 24 || sy > ch + 24) continue;
    var ca = Math.cos(a.a), sa = Math.sin(a.a);
    var kind = (a.state === ST.QUEEN) ? 'queen' : (a.caste === 1 ? 'major' : 'minor');

    if (detailed) antDetailed(c, a, sx, sy, z, kind);
    else antSimple(c, a, sx, sy, z, kind);

    if (a.carry){
      c.fillStyle = '#a8ee55';
      var fr = detailed ? z * 0.17 : 1.2 * z / 4;
      var fd = detailed ? 0.62 * z * FORM[kind].scale : 2.2 * z / 4;
      var fx = sx + ca * fd, fy = sy + sa * fd;
      if (detailed) ellipse(c, fx, fy, fr, fr * 0.85, 0);
      else c.fillRect(fx - fr, fy - fr, fr * 2, fr * 2);
    }
  }
};

})();
