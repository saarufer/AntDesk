/* core.js — 网格地形、地图生成、基础工具 */
(function(){
'use strict';
var A = window.AntSim || (window.AntSim = {});

// ---- 地块类型 ----
// STORE = 加工好的蚁面包；SEED = 搬回来还没碾碎的生种子
A.T = { SKY:0, SOIL:1, TUNNEL:2, STONE:3, FOOD:4, STORE:5, SEED:6 };
var T = A.T;

// 蚂蚁能通过的格子
A.walkable = function(t){ return t !== T.SOIL && t !== T.STONE; };

// ---- 随机数（可复现）----
A.rngFrom = function(seed){
  var a = seed >>> 0;
  return function(){
    a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// ---- 网格 ----
A.Grid = function(w, h){
  this.w = w; this.h = h;
  this.cells = new Uint8Array(w * h);
  this.tint  = new Uint8Array(w * h);   // 每格固定噪声，用来做纹理，避免闪烁
  this.surface = new Int16Array(w);     // 每列地表高度
  this.dirty = [];                      // 待重绘的格子索引
  this.dirtyFlag = new Uint8Array(w * h);
  this.dug = 0;                         // 已挖掘格数（统计用）
  this.fullRedraw = true;
};

A.Grid.prototype = {
  idx: function(x, y){ return y * this.w + x; },
  inB: function(x, y){ return x >= 0 && y >= 0 && x < this.w && y < this.h; },
  get: function(x, y){
    return (x >= 0 && y >= 0 && x < this.w && y < this.h) ? this.cells[y * this.w + x] : T.STONE;
  },
  set: function(x, y, v){
    if (!this.inB(x, y)) return;
    var i = y * this.w + x, old = this.cells[i];
    if (old === v) return;
    if (old === T.SOIL && v !== T.SOIL) this.dug++;
    this.cells[i] = v;
    if (!this.dirtyFlag[i]) { this.dirtyFlag[i] = 1; this.dirty.push(i); }
  },
  passable: function(x, y){ return A.walkable(this.get(x, y)); },
  isSoil: function(x, y){ return this.get(x, y) === T.SOIL; },
  // 周围有几格是土（判断"隧道壁"用）
  soilAround: function(x, y){
    var n = 0;
    for (var dy = -1; dy <= 1; dy++)
      for (var dx = -1; dx <= 1; dx++)
        if (this.get(x + dx, y + dy) === T.SOIL) n++;
    return n;
  }
};

// ---- 画一个圆形区域 ----
// onlySoil=true 只改写土（挖隧道用，不破坏天空和已有食物）
// force=true 连石头一起清掉（只给开局竖井用，蚂蚁自己是挖不动石头的）
A.disc = function(g, cx, cy, r, val, onlySoil, force){
  var r2 = r * r;
  var y0 = Math.floor(cy - r), y1 = Math.ceil(cy + r);
  var x0 = Math.floor(cx - r), x1 = Math.ceil(cx + r);
  for (var y = y0; y <= y1; y++){
    for (var x = x0; x <= x1; x++){
      var dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy > r2) continue;
      if (!g.inB(x, y)) continue;
      var t = g.get(x, y);
      if (t === T.STONE && val !== T.STONE && !force) continue;
      if (onlySoil && t !== T.SOIL && !(force && t === T.STONE)) continue;
      g.set(x, y, val);
    }
  }
};

// ---- 地形生成 ----
A.generate = function(g, rnd){
  var w = g.w, h = g.h, x, y, i;

  // 地表高度：三层平滑随机叠加
  var base = Math.floor(h * 0.20);
  var s = new Float32Array(w);
  var layers = [[46, 8], [15, 3.2], [6, 1.2]];
  for (var L = 0; L < layers.length; L++){
    var step = layers[L][0], amp = layers[L][1];
    var pts = [];
    for (i = 0; i <= Math.ceil(w / step) + 1; i++) pts.push((rnd() * 2 - 1) * amp);
    for (x = 0; x < w; x++){
      var f = x / step, i0 = Math.floor(f), t = f - i0;
      var tt = t * t * (3 - 2 * t);
      s[x] += pts[i0] + (pts[i0 + 1] - pts[i0]) * tt;
    }
  }

  for (x = 0; x < w; x++){
    var sy = Math.max(6, Math.min(h - 24, Math.round(base + s[x])));
    g.surface[x] = sy;
    for (y = 0; y < h; y++) g.cells[g.idx(x, y)] = (y < sy) ? T.SKY : T.SOIL;
  }

  // 世界边界 + 基岩
  for (y = 0; y < h; y++)
    for (var k = 0; k < 2; k++){ g.cells[g.idx(k, y)] = T.STONE; g.cells[g.idx(w - 1 - k, y)] = T.STONE; }
  for (x = 0; x < w; x++)
    for (y = h - 3; y < h; y++) g.cells[g.idx(x, y)] = T.STONE;

  // 石块：随机游走团块，越深越密（挖掘蚁绕不过去，洞形因此更自然）
  var blobs = Math.floor(w * h / 1600);
  for (var b = 0; b < blobs; b++){
    var cx = 3 + Math.floor(rnd() * (w - 6));
    var top = g.surface[cx];
    var depth = Math.pow(rnd(), 1.7);              // 偏向深处
    var cy = Math.floor(top + 6 + depth * (h - top - 10));
    if (cy <= top + 5) continue;
    var r = 1.1 + rnd() * 1.8, len = 3 + rnd() * 12, px = cx, py = cy, ang = rnd() * 6.283;
    for (i = 0; i < len; i++){
      A.disc(g, px, py, r, T.STONE, true);
      ang += (rnd() - 0.5) * 1.2;
      px += Math.cos(ang) * 1.2; py += Math.sin(ang) * 1.2;
      var cxi = Math.max(0, Math.min(w - 1, px | 0));
      if (py > h - 4 || py < g.surface[cxi] + 4) break;
    }
  }

  for (i = 0; i < w * h; i++) g.tint[i] = (rnd() * 255) | 0;
  g.dug = 0;
  g.dirty.length = 0;
  g.dirtyFlag.fill(0);
  g.fullRedraw = true;
};

// ---- 开局巢穴：竖井 + 两间房。按大头蚁(Pheidole)的习性，
// 浅处一间种子仓（离入口近，卸货方便），深处一间蚁后室（幼体也在这儿）。----
A.carveStartNest = function(g, cx, rnd){
  var x = cx, y = g.surface[cx] - 1, ang = Math.PI / 2, i;

  function shaft(steps){
    for (var k = 0; k < steps; k++){
      A.disc(g, x, y, 1.35, T.TUNNEL, true, true);
      ang += (rnd() - 0.5) * 0.5;
      ang = ang * 0.75 + (Math.PI / 2) * 0.25;   // 拉回竖直
      x += Math.cos(ang) * 1.1; y += Math.sin(ang) * 1.1;
    }
  }

  shaft(11);
  // 种子仓开在竖井"侧面"，用一条短巷连过去。
  // 直接开在竖井上的话，往下继续挖的主井会把仓的地板掏空，粮食就没处堆了。
  var side = (rnd() < 0.5) ? -1 : 1;
  var gx = x + side * 6.5, gy = y + 0.5;
  for (i = 0; i <= 8; i++){
    var tt = i / 8;
    A.disc(g, x + (gx - x) * tt, y + (gy - y) * tt, 1.3, T.TUNNEL, true, true);
  }
  var granary = { x: gx, y: gy, r: 4.0 };
  A.disc(g, gx, gy, granary.r, T.TUNNEL, true, true);

  shaft(13);
  // 蚁后室也开在侧面，而且开在竖井的尽头——只有一条短巷进出，是个盲端。
  // 真实蚁巢的蚁后室不在主通道上；开在路中间的话整巢的蚂蚁都会从她身上踩过去。
  var qside = -side;                       // 和种子仓分在两边
  var qx2 = x + qside * 6.0, qy2 = y + 2.0;
  for (i = 0; i <= 8; i++){
    var tq = i / 8;
    A.disc(g, x + (qx2 - x) * tq, y + (qy2 - y) * tq, 1.3, T.TUNNEL, true, true);
  }
  var queen = { x: qx2, y: qy2, r: 5.0 };
  A.disc(g, qx2, qy2, queen.r, T.TUNNEL, true, true);

  return { queen: queen, granary: granary, shaft: { x: x, y: y }, side: side };
};

})();
