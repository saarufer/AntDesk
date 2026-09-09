/* phero.js — 两套导航信息
   1) Field：从巢穴 / 洞口出发的 BFS 距离场。地形变了才重算，全局精确，
      蚂蚁顺着它下坡就能回家、上坡就能出洞，不需要 A*。
   2) 食物素：食物格持续散发 + 搬运蚁沿途补涂。范围有限，负责"招募"，
      第一只蚂蚁靠探索找到食物后，回程留下的味道会把同伴引过来。 */
(function(){
'use strict';
var A = window.AntSim;

A.PH = {
  FOOD_SRC: 30, FOOD_EVAP: 0.9985, FOOD_D: 0.38,
  CARRY_DEP: 1.6, CARRY_CAP: 9,     // 路径素上限压在食物源(30)之下，避免巢内形成假的"食物峰"
  NO_DEP_NEAR_NEST: 14,
  INTERVAL: 2
};

// ---------- BFS 距离场 ----------
// 蚂蚁站得住的格子：土/石头当然不行；天空里如果脚下也是天空、四周（含斜下方）
// 又没有墙可攀，那就是半空——蚂蚁不会飞，这种格子不能进入。
// 距离场必须只在这些格子里扩散，否则梯度会把蚂蚁引进"走得进、出不来"的坑。
// 判据要和 ants.js 里 gravity() 的攀附规则逐条一致。
function standable(g, x, y){
  var t = g.cells[y * g.w + x];
  if (t === 1 || t === 3) return false;                 // SOIL / STONE
  if (t !== 0) return true;                             // 地下的空腔都算
  if (g.get(x, y + 1) !== 0) return true;               // 脚下不是天空
  return !(g.passable(x - 1, y) && g.passable(x + 1, y) &&
           g.passable(x - 1, y + 1) && g.passable(x + 1, y + 1));   // 有墙可攀
}

// 场按上下左右扩散，不走斜角。蚂蚁每帧只挪 0.21 格，斜穿墙角要求两个坐标同时跨格，
// 实际穿不过去；场要是按"斜角能过"来算，就会把搬运蚁一路引进走不通的墙角
// （实测搬运蚁卡住数从 2 只涨到 51 只）。
// 代价是偶尔会出现只有斜口相连的小兜——那种情况交给 updateAnt 里的"自己挖出去"兜底。
var fieldId = 0;

A.Field = function(grid){
  this.id = ++fieldId;
  var n = grid.w * grid.h;
  this.g = grid;
  this.d = new Int32Array(n);   // -1 = 土 / 不可达
  this.q = new Int32Array(n);
};

A.Field.prototype.build = function(sx, sy){
  var g = this.g, w = g.w, h = g.h, n = w * h, cells = g.cells, d = this.d, q = this.q;
  d.fill(-1);
  sx = sx | 0; sy = sy | 0;
  // 起点若不在空腔里，就近找一个
  if (!standable(g, sx, sy)){
    var ok = false;
    for (var r = 1; r <= 6 && !ok; r++)
      for (var dy = -r; dy <= r && !ok; dy++)
        for (var dx = -r; dx <= r && !ok; dx++)
          if (standable(g, sx + dx, sy + dy)){ sx += dx; sy += dy; ok = true; }
    if (!ok) return;
  }
  var head = 0, tail = 0;
  var si = sy * w + sx;
  d[si] = 0; q[tail++] = si;
  while (head < tail){
    var i = q[head++], nd = d[i] + 1, x = i % w, j, t;
    if (i >= w)      { j = i - w; if (d[j] < 0 && standable(g, j % w, (j / w) | 0)){ d[j] = nd; q[tail++] = j; } }
    if (i + w < n)   { j = i + w; if (d[j] < 0 && standable(g, j % w, (j / w) | 0)){ d[j] = nd; q[tail++] = j; } }
    if (x > 0)       { j = i - 1; if (d[j] < 0 && standable(g, j % w, (j / w) | 0)){ d[j] = nd; q[tail++] = j; } }
    if (x < w - 1)   { j = i + 1; if (d[j] < 0 && standable(g, j % w, (j / w) | 0)){ d[j] = nd; q[tail++] = j; } }
  }
};

// 多源 BFS：从若干个巢室同时扩散，得到"到最近的某类巢室有多远"
A.Field.prototype.buildMulti = function(pts){
  var g = this.g, w = g.w, n = w * g.h, cells = g.cells, d = this.d, q = this.q;
  d.fill(-1);
  var head = 0, tail = 0, i;
  for (i = 0; i < pts.length; i++){
    var sx = pts[i].x | 0, sy = pts[i].y | 0;
    if (!standable(g, sx, sy)) continue;
    var si = sy * w + sx;
    if (d[si] >= 0) continue;
    d[si] = 0; q[tail++] = si;
  }
  if (!tail) return false;
  while (head < tail){
    var idx = q[head++], nd = d[idx] + 1, x = idx % w, j, t;
    if (idx >= w)    { j = idx - w; if (d[j] < 0 && standable(g, j % w, (j / w) | 0)){ d[j] = nd; q[tail++] = j; } }
    if (idx + w < n) { j = idx + w; if (d[j] < 0 && standable(g, j % w, (j / w) | 0)){ d[j] = nd; q[tail++] = j; } }
    if (x > 0)       { j = idx - 1; if (d[j] < 0 && standable(g, j % w, (j / w) | 0)){ d[j] = nd; q[tail++] = j; } }
    if (x < w - 1)   { j = idx + 1; if (d[j] < 0 && standable(g, j % w, (j / w) | 0)){ d[j] = nd; q[tail++] = j; } }
  }
  return true;
};

// 距离场本身已经只在"站得住"的格子里扩散了，这里直接用邻居梯度即可。
A.Field.prototype.pickGround = function(ant, descend){
  return this.pick(ant, descend);
};

A.Field.prototype.at = function(x, y){
  var g = this.g;
  return g.inB(x, y) ? this.d[y * g.w + x] : -1;
};

// descend=true 往距离小的方向（回家/出洞），false 往距离大的方向（往外走）
// 只看当前格的 8 个邻居：隔着墙采样会被对面隧道的低距离值吸引过去，
// 蚂蚁于是撞墙-滑行-再被吸引，在隧道迷宫里无限打转。邻居梯度不会跨墙，是精确的。
// 关键：**同一格里不重新挑方向**。距离场是按格给的，格没变答案就不该变；
// 而这个函数里有 0.25 的随机 tiebreak，逐帧重算的话，两个并列最优的邻居会每帧翻边——
// 蚂蚁就对着一个乱抖的目标不停转身，在窄隧道里看上去就是原地打转（实测占了打转的大头）。
// 缓存只有一格，够用了：一只蚂蚁一帧基本只查一个场。
A.Field.prototype.pick = function(ant, descend){
  var g = this.g, d = this.d, w = g.w;
  var cx = ant.x | 0, cy = ant.y | 0;
  var ck = cy * w + cx, kk = this.id * 2 + (descend ? 1 : 0);
  if (ant.navCell === ck && ant.navKey === kk) return ant.navRes;
  var hx = Math.cos(ant.a), hy = Math.sin(ant.a);
  var bestS = Infinity, bax = 0, bay = 0, bestV = -1, found = false;
  for (var dy = -1; dy <= 1; dy++){
    for (var dx = -1; dx <= 1; dx++){
      if (!dx && !dy) continue;
      var nx = cx + dx, ny = cy + dy;
      if (!g.inB(nx, ny)) continue;
      var v = d[ny * w + nx];
      if (v < 0) continue;
      // 同分时优先保持当前朝向，避免在等距的两格之间原地抖
      var inv = 1 / Math.sqrt(dx * dx + dy * dy);
      var tie = -((dx * inv) * hx + (dy * inv) * hy) * 0.4;
      // 打破并列用的偏好量：**按(格,方向)算的固定哈希**，不是每次重掷的随机数。
      // 距离场是整数，等距的邻居是常态而不是例外；不打破并列的话，同一格上所有蚂蚁
      // 永远选同一个邻居（排成单线），而且可能出现 A 指 B、B 指 A 的确定性死循环。
      // 但"打破对称"本该是做决定时掷一次，用 Math.random() 就变成了每秒 60 次的噪声源：
      // 同一格同一个局面，这一帧选左、下一帧选右，蚂蚁对着乱翻的目标不停转身。
      // 换成哈希之后，同一格永远给同一个答案（来回走多少趟都不会变），
      // 不同的格子答案依然不同 —— 原本的用意一点没丢。
      var h = ((ck * 2654435761 + ((dy + 1) * 3 + (dx + 1)) * 40503) >>> 0);
      var score = (descend ? v : -v) + tie + (h % 4096) / 16384;
      if (score < bestS){ bestS = score; bax = dx; bay = dy; bestV = v; found = true; }
    }
  }
  var res = { a: found ? Math.atan2(bay, bax) : ant.a, v: bestV, found: found };

  ant.navCell = ck; ant.navKey = kk; ant.navRes = res;
  return res;
};

// ---------- 食物素 ----------
A.Phero = function(grid){
  var n = grid.w * grid.h;
  this.g = grid;
  this.food = new Float32Array(n);
  this.tmp  = new Float32Array(n);
};

A.Phero.prototype.clear = function(){ this.food.fill(0); this.tmp.fill(0); };

A.Phero.prototype.step = function(sim){
  var P = A.PH, g = this.g, food = this.food, i;

  var stale = null;
  sim.foodCells.forEach(function(id){
    if (g.cells[id] !== A.T.FOOD){ (stale || (stale = [])).push(id); return; }
    if (food[id] < P.FOOD_SRC) food[id] = P.FOOD_SRC;
  });
  if (stale) for (i = 0; i < stale.length; i++) sim.foodCells.delete(stale[i]);

  var w = g.w, h = g.h, cells = g.cells, tmp = this.tmp;
  var D = P.FOOD_D, keep = 1 - D, evap = P.FOOD_EVAP;
  for (var y = 1; y < h - 1; y++){
    var row = y * w;
    for (var x = 1; x < w - 1; x++){
      var idx = row + x, t = cells[idx];
      if (t === 1 || t === 3){ tmp[idx] = 0; continue; }
      var sum = 0, n = 0, j;
      j = idx - w; t = cells[j]; if (t !== 1 && t !== 3){ sum += food[j]; n++; }
      j = idx + w; t = cells[j]; if (t !== 1 && t !== 3){ sum += food[j]; n++; }
      j = idx - 1; t = cells[j]; if (t !== 1 && t !== 3){ sum += food[j]; n++; }
      j = idx + 1; t = cells[j]; if (t !== 1 && t !== 3){ sum += food[j]; n++; }
      var v = (food[idx] * keep + (n ? (sum / n) * D : food[idx] * D)) * evap;
      tmp[idx] = v < 0.002 ? 0 : v;
    }
  }
  food.set(tmp);
};

// 信息素方向也按格缓存。蚂蚁停在味道的峰上时，7 个采样点的值几乎一样，
// 那个 1e-4 的随机项就足以让"最好的方向"每帧换一个，蚂蚁于是在峰顶上转圈。
A.Phero.prototype.pick = function(field, ant, sd){
  var g = this.g, bestV = -Infinity, bestA = ant.a, found = false;
  var pk = (ant.y | 0) * g.w + (ant.x | 0);
  if (ant.scCell === pk && ant.scRes) return ant.scRes;
  for (var k = -3; k <= 3; k++){
    var ang = ant.a + k * 0.42;
    var sx = (ant.x + Math.cos(ang) * sd) | 0;
    var sy = (ant.y + Math.sin(ang) * sd) | 0;
    if (!g.passable(sx, sy)) continue;
    // 同上：打破并列的偏好按采样点算，不每次重掷
    var hp = ((g.idx(sx, sy) * 2246822519) >>> 0);
    var v = field[g.idx(sx, sy)] + (hp % 1024) * 1e-7;
    if (v > bestV){ bestV = v; bestA = ang; found = true; }
  }
  var pres = { a: bestA, v: found ? bestV : 0, found: found };
  ant.scCell = pk; ant.scRes = pres;
  return pres;
};

})();
