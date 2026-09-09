/* sim.js — 世界 / 蚁群 / 巢室 / 育幼 / 分工 */
(function(){
'use strict';
var A = window.AntSim, T = A.T, ST = A.ST;

// 巢室用途：蚁后室（蚁后 + 全部幼体）/ 粮仓（存粮）/ 憩息室（闲置工蚁聚集）
A.ROOM = { QUEEN:0, GRANARY:1, REST:2 };
var R = A.ROOM;

A.newBrood = function(x, y, major){
  return { x: x, y: y, stage: 0, t: 0, fed: 0, hunger: 0, dead: false, fall: 0,
           major: !!major };
};

A.Sim = function(w, h, seed){
  this.grid = new A.Grid(w, h);
  this.phero = new A.Phero(this.grid);
  this.fNest  = new A.Field(this.grid);   // 到蚁后室
  this.fExit  = new A.Field(this.grid);   // 到地表洞口
  this.fStore = new A.Field(this.grid);   // 到最近的粮仓
  this.fRest  = new A.Field(this.grid);   // 到最近的憩息室
  this.fBrood = new A.Field(this.grid);   // 到"最饿的那只幼虫"
  this.fDig   = new A.Field(this.grid);   // 到最近的一个"值得开挖的掌子面"
  this.hasDig = false;
  // 巢室 flood fill 用的世代标记：比每次新建 {} 快一个数量级
  this.mark = new Int32Array(w * h);
  this.markGen = 0;
  this.rowBuf = new Int32Array(h);

  // 节奏参数（帧为单位，60 帧 ≈ 1 秒）
  this.EGG_COST = 4;
  this.LARVA_MEALS = 3;
  // 口粮很不均衡，这是真实蚁群的样子：养一只幼虫贵，成虫本身几乎不吃。
  // 幼虫一口 = MEAL_FOOD 份存粮，成虫是每 UPKEEP 帧才吃掉 1 份（兵蚁按 2 份算，个大）。
  // 单只成虫小到可以忽略，但蚁口一大就成了主要开销——种群规模因此会自己收住。
  this.MEAL_FOOD = 2;
  this.UPKEEP = 18000;          // ≈5 个游戏日才吃 1 份
  this.nWorkers = 0; this.nMajors = 0;
  this.DAY = 3600;              // 游戏内一天 = 3600 帧（1× 速度下 60 秒）
  this.STARVE = 5400;           // 幼虫多久没吃上就饿死（和生长速度无关）
  this.setGrowth(1);            // 默认按真实发育周期
  this.QUEEN_STORE = 0;       // 蚁后室只放幼体，不当粮仓（大头蚁的种子仓是独立的）
  // 兵蚁（大工蚁）：蚁口够大之后才分化，吃得多、发育慢，占比有上限
  this.MAJOR_MEALS = 5;
  this.MAJOR_PUPA = 720;
  this.targetPop = 90;         // 目标蚁口：接近它产卵就越来越慢，到了就停
  this.SOLDIER_MIN_POP = 24;   // 早点出兵蚁，否则没人碾种子
  this.SOLDIER_RATIO = 0.10;   // 大头蚁的兵蚁占比通常在 10% 上下
  this.YOUNG_AGE = 5400;      // 3600 帧 = 1 天；这个年龄以下算"新兵"

  this.reset(seed);
};

A.Sim.prototype.reset = function(seed){
  var g = this.grid;
  this.rnd = A.rngFrom(seed || ((Math.random() * 1e9) | 0));
  A.generate(g, this.rnd);
  this.phero.clear();

  var cx = (g.w / 2) | 0;
  var start = A.carveStartNest(g, cx, this.rnd);
  this.nest = { x: start.queen.x, y: start.queen.y };
  this.entrance = { x: cx, y: Math.max(1, g.surface[cx] - 1) };

  this.ants = [];
  this.foodCells = new Set();
  this.frontiers = [];
  this.rooms = [
    { x: start.queen.x,   y: start.queen.y,   r: start.queen.r,   kind: R.QUEEN,   cells: [], cap: 0, filled: 0 },
    { x: start.granary.x, y: start.granary.y, r: start.granary.r, kind: R.GRANARY, cells: [], cap: 0, filled: 0 }
  ];
  // 竖井。文献里的大头蚁巢是"洞口下面一条（最多四条）竖井 + 井壁上的侧室"，
  // 整个巢落在洞口的垂直投影上，而不是四处摊开。
  //   x     这条井的目标列
  //   top   这条井从哪个深度开始（侧室的计划层从这儿往下排）
  //   bx,by 已经挖到的底端
  // 侧室开在哪些深度不用记状态：按 chamberGap 从 top 往下排出"计划层"，
  // 哪一层还没有室就去挖哪一层（见 nextChamber）。这样蚁群长大、间距变密之后，
  // 新的室会自动补在已有的两间之间，而不是挖到限深就没活干了。
  // 主井的目标列就是起始竖井那一列。
  // 试过往旁边让 5 格（想避开蚁后室），但侧室的计划层是按这一列排的，
  // 而那一列在浅处还是实土——工地落在土里，蚂蚁根本认领不到。
  // 绕开蚁后室交给挖掘时"只许往外挖、不许往她那边挖"那条规则，井会自己拐过去。
  this.shafts = [{ x: start.shaft.x, bx: start.shaft.x, by: start.shaft.y,
                   top: g.surface[cx], busy: 0 }];
  this.storeCap = 0;
  this.hasRest = false;
  this.hasBrood = false;
  this.terrainDirty = true;
  this.tick = 0;
  this.dbg = { feed: 0, nurseTimeout: 0, grind: 0, troph: 0, report: 0 };   // 调参用的计数器
  this.fx = [];                             // 这一帧发生的视觉事件（挖掘点），渲染层消费
  this.colony = { food: 25, raw: 0, recruit: 0, brood: [], hauled: 0, born: 0, bornMajor: 0, starved: 0, spill: 0 };

  var q = new A.Ant(this.nest.x, this.nest.y, ST.QUEEN);
  q.reserve = 10;                    // 起步口粮，等侍从蚁就位
  this.ants.push(q);
  this.queen = q;
  for (var i = 0; i < 16; i++)
    this.ants.push(new A.Ant(this.nest.x + (this.rnd() - 0.5) * 6, this.nest.y + (this.rnd() - 0.5) * 4));
  // 开局直接给一只兵蚁：没有大颚就没人碾种子，巢群会卡在起步阶段
  this.ants.push(new A.Ant(this.nest.x, this.nest.y, undefined, A.CASTE.MAJOR));

  this.refreshTerrain();

  // 保险：万一开局竖井还是没通到地表，直上直下强行打通一条
  if (this.fNest.at(this.entrance.x, this.entrance.y) < 0){
    var nx = this.nest.x, ny = this.nest.y;
    var top = g.surface[Math.max(0, Math.min(g.w - 1, nx | 0))] - 1;
    for (var k = 0; k < 300 && ny > top; k++){
      A.disc(g, nx, ny, 1.4, T.TUNNEL, true, true);
      ny -= 1;
    }
    this.refreshTerrain();
  }
};

// ---- 挖掘蚁在巷道尽头挖出一间房时登记；离已有巢室太近就算并入，不另立一间 ----
// 侧室尺寸随深度递减（巢室面积"上重下轻"），形状是扁的（碟状），不是圆的
// 从粮仓取粮。**只有真站在粮仓里才拿得到**，拿走的那一份会叼在蚂蚁身上。
// 巢里的存粮不能凭空减少：喂幼虫、喂蚁后、自己吃，都得先有蚂蚁跑一趟把粮叼出来。
A.Sim.prototype.takeFood = function(ant, n){
  if (this.colony.food < n) return false;
  var d = this.fStore.at(ant.x | 0, ant.y | 0);
  if (d < 0 || d > 1) return false;                  // 不在粮仓跟前
  this.colony.food -= n;
  ant.load += n;
  return true;
};

A.Sim.prototype.chamberSize = function(y){
  var d = y - this.grid.surface[Math.max(0, Math.min(this.grid.w - 1, this.shafts[0].x | 0))];
  if (d < 0) d = 0;
  return {
    rx: Math.max(2.8, 7.2 - d * 0.058),      // 半宽：浅处 7.2 格 → 深处 2.8 格
    ry: Math.max(1.4, 2.3 - d * 0.011)       // 半高：始终比半宽小得多 = 碟状
  };
};

// 侧室的垂直间距随深度加大（浅处密、深处疏）
A.Sim.prototype.chamberGap = function(y){
  var d = y - this.grid.surface[Math.max(0, Math.min(this.grid.w - 1, this.shafts[0].x | 0))];
  if (d < 0) d = 0;
  // 间距随深度加大（文献：越深越疏），同时**随蚁群变密**：
  // 蚁群长大了，计划层就变多，新的室会补在已有的两间之间——
  // 真实蚁群扩巢就是这么扩的，也让"挖掘"这件事一直有活干，
  // 而不是挖到限深就彻底停摆（那样玩家看到的就是"他们不挖了"）。
  var f = 1.2 - (this.nWorkers + this.nMajors) / 220;
  if (f < 0.75) f = 0.75; else if (f > 1.2) f = 1.2;
  return (3.6 + d * 0.085) * f;
};

// 这条井上"按计划该有、但还没挖"的最浅那一层。没有就返回 null。
// 这条井在深度 y 上真正挖通的那一列。竖井是摆动着往下挖的，`s.x` 只是它的目标列，
// 浅处的井并不在这一列上——按 s.x 去定工地，工地会落在实土里，蚂蚁根本认领不到
// （实测 100% 的时间"没有工地"）。
A.Sim.prototype.shaftCellAt = function(s, y){
  var g = this.grid, cx = s.x | 0, yy = y | 0;
  if (yy < 1 || yy >= g.h - 1) return null;
  for (var d = 0; d <= 8; d++){
    if (g.passable(cx - d, yy)) return cx - d;
    if (d && g.passable(cx + d, yy)) return cx + d;
  }
  return null;
};

A.Sim.prototype.nextChamber = function(s, maxD){
  // 从**近地表**开始往下排计划层，不是从井底开始：文献里巢室面积"上重下轻"，浅处最密。
  // 上面那一段本来就有种子仓和蚁后室，扫描时会被"这一层已经有室了"跳过。
  var qr = this.rooms[0];
  var y = s.top + 12, idx = 0;
  while (y < maxD - 2){
    var sz = this.chamberSize(y);
    var sx = this.shaftCellAt(s, y);                 // 这一层井在哪一列
    if (sx === null){                                // 还没挖到这一层
      if (s.by < y - 1) return { y: y, side: 1, rx: sz.rx, ry: sz.ry, sx: s.x | 0, need: 1 };
      y += this.chamberGap(y); idx++; continue;
    }
    for (var t = 0; t < 2; t++){                     // 这一边不行就试另一边
      var side = ((idx + t) % 2) ? -1 : 1;
      var x1 = sx + side * (sz.rx + 1.0);
      // 这个"已经有室了"的判据必须和 addRoom 的合并半径**用同一个数**（6.5 格）。
      // 两边不一致的话，会出现"计划层觉得空着、addRoom 觉得太近不给登记"的夹缝：
      // 蚂蚁把那一层挖了，却登记不上，下次扫描又是同一层——
      // 实测同一个地方被反复挖了 937 次，已挖格数几乎不动。
      var mid = (sx + x1) / 2, have = false;
      for (var i = 0; i < this.rooms.length; i++){
        var m = this.rooms[i], dx = m.x - mid, dy = m.y - y;
        if (dx * dx + dy * dy < 42){ have = true; break; }
      }
      if (have) continue;
      // 会不会碰到蚁后室：要按"横着扫出去的那一段"到她的距离算。
      // 用中心点距离 + (r + 半宽 + 4) 的话半径能到 15 格，等于把大半个巢判成禁区，
      // 计划层几乎全被挡掉——实测按现实速度 100% 的时间没有工地。
      var lo = Math.min(sx, x1), hi = Math.max(sx, x1);
      var px = qr.x < lo ? lo : (qr.x > hi ? hi : qr.x);
      var qdx = qr.x - px, qdy = qr.y - y, need = qr.r + sz.ry + 3;
      if (qdx * qdx + qdy * qdy <= need * need) continue;
      return { y: y, side: side, rx: sz.rx, ry: sz.ry, sx: sx, need: 0 };
    }
    y += this.chamberGap(y);
    idx++;
  }
  return null;
};

A.Sim.prototype.addRoom = function(x, y, r){
  for (var i = 0; i < this.rooms.length; i++){
    var m = this.rooms[i], dx = m.x - x, dy = m.y - y;
    if (dx * dx + dy * dy < 42) return null;    // 相距 6.5 格以内才算并入旧巢室
                                                // （文献里侧室就是又小又密的，阈值太大会把相邻两间吃掉）
  }
  // 用途留到 refreshTerrain 里定：此刻距离场还是旧的，新挖的格子查出来是 -1
  var room = { x: x, y: y, r: r, kind: -1, cells: [], cap: 0, filled: 0 };
  this.rooms.push(room);
  this.terrainDirty = true;
  return room;
};

// 兵蚁幼虫要多喂两口
// 生长速度：1 = 真实发育周期（大头蚁卵→成虫大致 40 天上下，随种类和温度差别很大）。
// 这不是游戏加速——游戏加速是每帧多跑几步模拟，这里改的是发育本身需要多少天。
A.Sim.prototype.setGrowth = function(mult){
  this.growth = mult;
  this.EGG_T      = Math.max(30, Math.round(43200 / mult));   // 12 天
  this.LARVA_T    = Math.max(40, Math.round(57600 / mult));   // 16 天
  this.PUPA_T     = Math.max(30, Math.round(43200 / mult));   // 12 天
  this.MAJOR_PUPA = Math.max(45, Math.round(64800 / mult));   // 兵蚁发育更久
  this.EGG_CD     = Math.max(30, Math.round(31000 / mult));
};

// 产卵间隔的放大倍数：蚁口越接近目标，产得越慢，到了就完全停。
// 蚂蚁不会死，所以蚁口只能靠产卵这一头来收——不收的话它只会一直涨，
// 屏幕上密密麻麻反而不好看。
// 用三次方是为了让前 70% 几乎按正常速度长，最后一段才明显慢下来。
A.Sim.prototype.layDamp = function(pop){
  var t = pop / this.targetPop;
  if (t >= 1) return 0;                       // 0 = 停产
  var room = 1 - t * t * t;
  return room < 0.06 ? 0.06 : room;
};

A.Sim.prototype.mealsFor = function(b){
  return b.major ? this.MAJOR_MEALS : this.LARVA_MEALS;
};

// 这一枚卵要不要养成兵蚁：蚁口够大、且现有兵蚁占比还没到上限
A.Sim.prototype.wantMajorEgg = function(){
  var ants = this.ants, tot = 0, maj = 0, i;
  for (i = 1; i < ants.length; i++){
    tot++;
    if (ants[i].caste === A.CASTE.MAJOR) maj++;
  }
  if (tot < this.SOLDIER_MIN_POP) return false;
  for (i = 0; i < this.colony.brood.length; i++) if (this.colony.brood[i].major) maj++;
  return (maj / tot) < this.SOLDIER_RATIO;
};

// 点在哪个憩息室里（找不到返回 null）
A.Sim.prototype.restRoomAt = function(x, y){
  for (var i = 1; i < this.rooms.length; i++){
    var m = this.rooms[i];
    if (m.kind !== R.REST) continue;
    var dx = x - m.x, dy = y - m.y, rr = m.r + 1;
    if (dx * dx + dy * dy <= rr * rr) return m;
  }
  return null;
};

A.Sim.prototype.inRestRoom = function(x, y){
  for (var i = 1; i < this.rooms.length; i++){
    var m = this.rooms[i];
    if (m.kind !== R.REST) continue;
    var dx = x - m.x, dy = y - m.y, rr = m.r + 1;
    if (dx * dx + dy * dy <= rr * rr) return true;
  }
  return false;
};

// ---- 地形变了之后重算：距离场 + 巢室格子清单 + 可开挖点 ----
A.Sim.prototype.refreshTerrain = function(){
  var g = this.grid, i, x, y, q;

  this.fNest.build(this.nest.x | 0, this.nest.y | 0);
  this.fExit.build(this.entrance.x, this.entrance.y);

  // 1) 每间巢室：先算出属于它的空腔格子，再算其中有多少"堆得住"
  var mark = this.mark, rowBuf = this.rowBuf;
  for (i = 0; i < this.rooms.length; i++){
    var m = this.rooms[i], list = [];
    var rr = m.r * m.r, cx0 = m.x | 0, cy0 = m.y | 0;

    // 从房间中心 flood fill，只取这间房自己的空腔——否则碰巧穿过圆盘的
    // 别的隧道也会被算成仓库的一部分。
    if (g.passable(cx0, cy0)){
      var gen = ++this.markGen;
      var queue = [g.idx(cx0, cy0)], head = 0;
      mark[queue[0]] = gen;
      while (head < queue.length){
        var id0 = queue[head++];
        list.push(id0);
        var qx = id0 % g.w, qy = (id0 / g.w) | 0;
        for (var nb = 0; nb < 4; nb++){
          var nx2 = qx + (nb === 0 ? -1 : nb === 1 ? 1 : 0);
          var ny2 = qy + (nb === 2 ? -1 : nb === 3 ? 1 : 0);
          if (!g.inB(nx2, ny2)) continue;
          var ddx = nx2 - m.x, ddy = ny2 - m.y;
          if (ddx * ddx + ddy * ddy > rr) continue;
          var nid2 = ny2 * g.w + nx2;
          if (mark[nid2] === gen) continue;
          var t2 = g.cells[nid2];
          if (t2 === T.SOIL || t2 === T.STONE) continue;
          mark[nid2] = gen;
          queue.push(nid2);
        }
      }
    }

    // 只保留"够宽"的行：从巢室接出去的竖井也在圆盘里，而竖井往往是房间最低的
    // 部分，不排掉的话粮堆会先顺着竖井往上垒成一根细柱子。
    var y0r = Math.max(0, Math.floor(m.y - m.r)), y1r = Math.min(g.h - 1, Math.ceil(m.y + m.r));
    for (q = y0r; q <= y1r; q++) rowBuf[q] = 0;
    for (q = 0; q < list.length; q++) rowBuf[(list[q] / g.w) | 0]++;
    var wide = [];
    for (q = 0; q < list.length; q++)
      if (rowBuf[(list[q] / g.w) | 0] >= 4) wide.push(list[q]);
    // 小房间可能被这条过滤清空。粮仓空了没关系（本来就堆不下），
    // 但憩息室空了的话待命蚁会全部回退到"房间中心"那一个点上，挤成一坨。
    if (wide.length) list = wide;
    list.sort(function(a, b){ return b - a; });     // 索引大 = 行号大 = 更靠下
    m.cells = list;

    // 支撑传递（自下而上）：下面是实土，或下面那格本身也堆得住，才算堆得住。
    // 房间底下是别的空腔的话，这个数会很小 —— 那种房间不适合当粮仓。
    var gen2 = ++this.markGen, cnt = 0;
    for (q = 0; q < list.length; q++){
      var idq = list[q], bx2 = idq % g.w, by2 = ((idq / g.w) | 0) + 1;
      var bt = g.get(bx2, by2);
      if (bt === T.SOIL || bt === T.STONE || (by2 < g.h && mark[by2 * g.w + bx2] === gen2)){
        mark[idq] = gen2; cnt++;
      }
    }
    m.support = cnt;
  }

  // 2) 给还没定用途的新巢室分配用途（此时 fNest 和地板数据都是最新的）
  var gran = 0, rest = 0;
  for (i = 1; i < this.rooms.length; i++){
    if (this.rooms[i].kind === R.GRANARY) gran++;
    else if (this.rooms[i].kind === R.REST) rest++;
  }
  var tight = this.colony ? (this.colony.food + this.colony.raw > this.storeCap * 0.7) : true;
  for (i = 1; i < this.rooms.length; i++){
    var nr = this.rooms[i];
    // 已经在用的粮仓，如果地板后来被挖穿了，降级成憩息室——
    // 否则粮堆会挂在下面那个洞的上方，很怪
    if (nr.kind === R.GRANARY && i > 1 && gran > 2 && nr.cells.length > 0 &&
        nr.support < nr.cells.length * 0.28){
      nr.kind = R.REST; gran--; rest++;
      continue;
    }
    if (nr.kind >= 0) continue;
    // 地板是漏的（撑得住的格子太少）就不能当粮仓，否则粮堆会挂在下面那个洞的上方
    var floored = nr.cells.length > 0 && nr.support >= nr.cells.length * 0.55;
    if (!floored){ nr.kind = R.REST; rest++; }
    else if (tight || gran <= rest){ nr.kind = R.GRANARY; gran++; }
    else { nr.kind = R.REST; rest++; }
  }

  // 3) 仓容与各距离场的源
  var srcStore = [], srcRest = [];
  this.storeCap = 0;
  for (i = 0; i < this.rooms.length; i++){
    var m2 = this.rooms[i];
    if (m2.kind === R.REST){ m2.cap = 0; srcRest.push(m2); }
    else {
      m2.cap = (m2.kind === R.QUEEN) ? Math.min(this.QUEEN_STORE, m2.support) : m2.support;
      this.storeCap += m2.cap;
      srcStore.push(m2);
    }
  }

  // 兜底：万一所有粮仓的地板都被挖穿了，临时把蚁后室也拿来存点粮，
  // 否则食物无处可存 → 蚁后攒不够粮产卵 → 巢群卡死
  if (this.storeCap < 12 && this.rooms.length){
    var qr = this.rooms[0];
    qr.cap = Math.min(20, qr.support);
    this.storeCap += qr.cap;
  }

  // 育幼导航：从"最饿的那只幼虫"出发建一张单源距离场。
  // 保姆蚁全程顺着它走，BFS 下坡一定能到；顺带自动实现"优先救最饿的"。
  var hungriest = null, hmax = -1;
  var bl = this.colony ? this.colony.brood : [];
  for (i = 0; i < bl.length; i++){
    var hb = bl[i];
    if (hb.stage !== 1 || hb.fed >= this.mealsFor(hb)) continue;
    if (hb.hunger > hmax){ hmax = hb.hunger; hungriest = hb; }
  }
  this.hasBrood = false;
  if (hungriest && g.passable(hungriest.x | 0, hungriest.y | 0)){
    this.fBrood.build(hungriest.x | 0, hungriest.y | 0);
    this.hasBrood = true;
  }

  this.fStore.buildMulti(srcStore);
  this.hasRest = srcRest.length ? this.fRest.buildMulti(srcRest) : false;

  // 可开挖点：贴着土的隧道壁。蚁后室及其周边不给挖——
  // 一旦有人从蚁后室的墙上开新巷道，那间房就从盲端变成过道了。
  var qroom = this.rooms[0];
  // 这个半径必须 >= ants.js 里挖掘时的禁区（qr0.r + 5），否则会派人去一个
  // "走到了也不许挖"的点：蚂蚁到了就白磨，磨完撤、撤完又被派回同一个点。
  var qex = qroom.r + 5.5, qex2 = qex * qex;
  var frontiers = [];
  for (y = 0; y < g.h - 4; y++){
    for (x = 3; x < g.w - 3; x++){
      i = g.idx(x, y);
      var c = g.cells[i];
      if (c !== T.TUNNEL && c !== T.STORE && c !== T.SEED) continue;
      if (y < g.surface[x] + 4) continue;
      if (g.soilAround(x, y) < 3) continue;
      var qdx = x - qroom.x, qdy = y - qroom.y;
      if (qdx * qdx + qdy * qdy < qex2) continue;
      frontiers.push(i);
    }
  }
  this.frontiers = frontiers;

  // 到"工地"的距离场：源点就是当前几处能开工的地方（井底 / 该开室的那一层）。
  // 多源场找不到指定的某一个点，但挖掘本来就不挑——走到最近那个工地就地认领即可。
  var sites = this.digSites();
  this.hasDig = sites.length ? this.fDig.buildMulti(sites) : false;

  this.terrainDirty = false;
};

// ---- 投喂：按列往下落地堆叠，保证食物堆是实心的、贴着地面 ----
A.Sim.prototype.feed = function(tx, ty, amount){
  var g = this.grid;
  if (!g.inB(tx, ty) || !g.passable(tx, ty)) return 0;
  var r = Math.max(1.2, Math.sqrt(amount) / 1.4);
  var span = Math.ceil(r), placed = 0;
  for (var dx = -span; dx <= span && placed < amount; dx++){
    var x = tx + dx;
    if (!g.inB(x, ty) || !g.passable(x, ty)) continue;
    var frac = 1 - Math.abs(dx) / (r + 0.6);
    if (frac <= 0) continue;
    var col = Math.max(1, Math.round(amount / (span * 2 + 1) * frac * 1.9));
    var y = ty;
    while (y + 1 < g.h && g.passable(x, y + 1)) y++;      // 落到地面
    for (var k = 0; k < col && placed < amount; k++){
      var yy = y - k;
      if (!g.inB(x, yy)) break;
      var t = g.get(x, yy);
      if (t === T.FOOD) continue;                          // 已有食物就往上叠
      if (t !== T.SKY && t !== T.TUNNEL) break;
      g.set(x, yy, T.FOOD);
      this.foodCells.add(g.idx(x, yy));
      placed++;
    }
  }
  return placed;
};

// ---- 食物塌落：下面被搬空了就往下掉，免得剩一堆蚂蚁够不着的悬空食物 ----
A.Sim.prototype.settleFood = function(){
  var g = this.grid, drop = [], gone = [], i;
  this.foodCells.forEach(function(id){
    if (g.cells[id] !== T.FOOD){ gone.push(id); return; }
    var x = id % g.w, y = (id / g.w) | 0, b = g.get(x, y + 1);
    if (b === T.SKY || b === T.TUNNEL) drop.push(id);
  });
  for (i = 0; i < gone.length; i++) this.foodCells.delete(gone[i]);
  drop.sort(function(a, b){ return b - a; });              // 先处理最下面的
  for (i = 0; i < drop.length; i++){
    var id = drop[i], x = id % g.w, y = (id / g.w) | 0;
    // 一次落到底，不是一帧挪一格。
    // 蚂蚁只够得着身边 3×3，从五格高的粮堆下半截抽走一格是躲不掉的，
    // 上面整摞必然要塌。问题出在**塌的速度**：以前每 20 帧才落 1 格（每秒 3 格），
    // 于是整堆食物在屏幕上一格一格地慢慢蠕动，看着像食物自己在动
    // ——实测这种"自己往下掉"的次数是"被蚂蚁搬走"的 5~6 倍。
    // 沙堆是一瞬间落定的，这里也一样：塌方仍然发生，但没有中间过程可看。
    var ny = y;
    while (ny + 1 < g.h){
      var b = g.get(x, ny + 1);
      if (b !== T.SKY && b !== T.TUNNEL) break;
      ny++;
    }
    if (ny === y) continue;
    g.set(x, y, y < g.surface[x] ? T.SKY : T.TUNNEL);
    g.set(x, ny, T.FOOD);
    this.foodCells.delete(id);
    this.foodCells.add(g.idx(x, ny));
  }
};

// 一件挖掘活的"工地"在哪。文献里的大头蚁巢是这么长大的：
// 先把竖井往下延，到了该开室的深度就在井壁上挖一间扁扁的侧室（左右交替），
// 蚁群再大就**另起一条竖井**（最多四条），而不是把老巢往横里摊。
// 井该挖多深：跟着蚁口走。不设上限的话，头一批挖掘蚁会一口气把井钻到基岩，
// 巢变成一根细长的钉子，侧室也来不及跟上。
A.Sim.prototype.shaftLimit = function(){
  var surf = this.grid.surface[Math.max(0, Math.min(this.grid.w - 1, this.shafts[0].x | 0))];
  // 基数必须明显低于起始巢的底部（起始竖井已经挖到地表以下约 25 格）。
  // 之前基数只有 +16，算出来的限深比起始井底还浅，于是**开局就没活可干**——
  // 实测按现实速度跑 4 万帧，100% 的时间没有工地，一格也没挖。
  return Math.min(this.grid.h - 16, surf + 30 + (this.nWorkers + this.nMajors) * 0.75);
};

A.Sim.prototype.digSites = function(){
  var out = [], maxD = this.shaftLimit();
  for (var i = 0; i < this.shafts.length; i++){
    var s = this.shafts[i];
    if (s.busy > 0 || s.by >= maxD) continue;
    var nc = this.nextChamber(s, maxD);
    if (!nc) continue;                                                     // 这条井暂时没活
    if (nc.need || s.by < nc.y - 1) out.push({ x: s.bx | 0, y: s.by | 0, si: i });   // 工地在井底
    else                            out.push({ x: nc.sx,   y: nc.y | 0, si: i });   // 工地在该开室的那一层
  }
  return out;
};

// 蚂蚁走到工地了，认领这件活
A.Sim.prototype.claimDigTask = function(ant){
  var sites = this.digSites();
  if (!sites.length) return null;
  var best = null, bd = 1e9;
  for (var i = 0; i < sites.length; i++){
    var dx = sites[i].x - ant.x, dy = sites[i].y - ant.y, d = dx * dx + dy * dy;
    if (d < bd){ bd = d; best = sites[i]; }
  }
  if (!best || bd > 400) return null;                 // 离工地还远，不算到
  var s = this.shafts[best.si];
  s.busy = 1200;                                      // 一件活一次只让一只蚂蚁干
  var maxD = this.shaftLimit();
  var nc = this.nextChamber(s, maxD);
  if (!nc){ s.busy = 0; return null; }
  if (nc.need || s.by < nc.y - 1){
    // 往下延井：目标点在这一层再往下 2 格，顺便朝这条井的目标列靠拢
    return { kind: 0, si: best.si, x: s.x, y: Math.min(nc.y + 2, maxD), r: 1.25 };
  }
  // 开侧室：从井壁横着扫出去，扫出来就是一个扁扁的碟形腔
  return { kind: 1, si: best.si, x: nc.sx + nc.side * (nc.rx + 1.0), y: nc.y, r: nc.ry };
};

A.Sim.prototype.finishDigTask = function(ant){
  var s = this.shafts[ant.digSi];
  if (!s) return;
  s.busy = 0;
  if (ant.digKind === 0){
    if (ant.y > s.by){ s.bx = ant.x; s.by = ant.y; }
  } else {
    // 按规划的那一层登记，不按蚂蚁停在哪——登记进 rooms 之后，
    // nextChamber 扫描时就知道这一层已经有了，自然会去找下一个缺口。
    this.addRoom((s.x + ant.x) / 2, ant.ty, Math.max(2.6, Math.abs(ant.x - s.x) / 2));
  }
  this.terrainDirty = true;
};

// 蚁群够大就另起一条竖井（文献：最多四条）。新井从老井上部分叉，仍然只有一个洞口。
A.Sim.prototype.maybeAddShaft = function(workers){
  if (this.shafts.length >= 4) return;
  if (workers < this.shafts.length * 25 + 20) return;   // 默认蚁口 90 大概能长到 3 条井
  var g = this.grid, s0 = this.shafts[0];
  var jy = g.surface[Math.max(0, Math.min(g.w - 1, s0.x | 0))] + 9;
  var used = {}, i;
  for (i = 0; i < this.shafts.length; i++) used[this.shafts[i].x | 0] = 1;
  var side = (this.shafts.length % 2) ? -1 : 1;
  var nx = s0.x + side * (9 + this.shafts.length * 3);
  if (nx < 14 || nx > g.w - 14) nx = s0.x - side * (9 + this.shafts.length * 3);
  if (nx < 14 || nx > g.w - 14 || used[nx | 0]) return;
  // 别把新井开进蚁后室
  var qr = this.rooms[0], qd = Math.abs(nx - qr.x);
  if (qd < qr.r + 7 && Math.abs(jy - qr.y) < qr.r + 7) return;
  this.shafts.push({ x: nx, bx: s0.x, by: jy, top: jy - 6, busy: 0 });
};

A.Sim.prototype.pickFrontier = function(){
  var list = this.frontiers, g = this.grid;
  if (!list.length) return null;
  var best = null, bestScore = -Infinity;
  for (var k = 0; k < 4; k++){
    var i = list[(Math.random() * list.length) | 0];
    var c = g.cells[i];
    if (c !== T.TUNNEL && c !== T.STORE && c !== T.SEED) continue;
    var y = (i / g.w) | 0, x = i % g.w;
    // 偏好更深、离巢更远的位置，新巷道才会往外铺而不是在老巢里打转
    var score = y + Math.abs(x - this.nest.x) * 0.6 + Math.random() * 15;
    if (score > bestScore){ bestScore = score; best = { x: x, y: y }; }
  }
  return best;
};

// ---- 分工 ----
// 没有终身职业，每 45 帧按当前需求重新指派一次。两条倾向性：
//   年龄  —— 新兵在巢内育幼/挖掘，老兵才出门觅食（真实蚂蚁就是这样，学名 temporal polyethism）
//   品级  —— 兵蚁不带孩子，优先去挖掘和守洞口
A.Sim.prototype.assignJobs = function(){
  var col = this.colony, ants = this.ants, i, k, a;
  var workers = 0, majors = 0, diggers = 0, nurses = 0, guards = 0, grinders = 0, tenders = 0;
  var order = [];

  for (i = 0; i < ants.length; i++){
    a = ants[i];
    if (a.state === ST.QUEEN) continue;
    workers++; order.push(i);
    if (a.caste === A.CASTE.MAJOR) majors++;
    if (a.state === ST.DIG) diggers++;
    else if (a.state === ST.NURSE) nurses++;
    else if (a.state === ST.GUARD) guards++;
    else if (a.state === ST.PROCESS) grinders++;
    else if (a.state === ST.ATTEND) tenders++;
  }
  this.nWorkers = workers; this.nMajors = majors;    // 给成虫口粮用
  order.sort(function(p, q){ return ants[p].age - ants[q].age; });   // 年轻的排前面

  var hungry = 0;
  for (i = 0; i < col.brood.length; i++){
    var b = col.brood[i];
    if (b.stage === 1 && b.fed < this.mealsFor(b)) hungry++;
  }

  var wantNurse = (col.food < 2) ? 0 : Math.min(hungry, Math.max(1, Math.floor(workers * 0.35)));
  var roomy = this.grid.dug > 260 + workers * 42;
  // 存粮快满、或者最近有种子因为装不下被倒掉，都说明该扩仓了
  var needStore = col.food > this.storeCap * 0.85 || col.spill > 3;
  // 扩仓不能跟"挖着玩"用同一条粮线。仓不够 → 种子装不下被倒掉 → 存粮一直贴着 0
  // → 又凑不齐挖掘的本钱 → 仓永远不够，这是个死锁：实测蚁群被锁在 120 只上下，
  // 搬回来的种子有一半白扔。挖一间粮仓才几口粮（0.09/格），该优先给它。
  this.maybeAddShaft(workers);
  var canDig = this.hasDig;          // 有工地才谈得上挖
  // 一间侧室才几口粮（8×4 格 × 0.09），而且工地数量本来就被竖井模型卡住了，
  // 不会像以前那样无限扩张，所以门槛可以放低一点，巢才不至于太空。
  var surplusDig = canDig && col.food > 12 && !roomy;
  var storeDig   = canDig && needStore && col.food > 1 &&              // 仓不够，非扩不可
                   this.grid.dug < 260 + workers * 120;
  // 扩仓只派一小队。放开到 8% 的话，挖掘会把多出来的收成整口吃掉——
  // 实测粮食支出里挖掘从 83 涨到 668，蚁口一点没涨，等于白挖。
  var wantDig = surplusDig ? Math.max(1, Math.round(workers * 0.08))
              : storeDig   ? Math.min(3, Math.max(1, Math.round(workers * 0.02)))
              : 0;
  var wantGuard = Math.round(majors * 0.6);
  // 侍从蚁：蚁后身边始终要有人，最少 3 只，随蚁口略增
  var wantTend = Math.min(8, Math.max(3, 2 + Math.floor(workers * 0.06)));
  // 碾种子：生种子越多派的人越多。存粮见底时这件事最优先——不碾就没饭吃。
  var wantGrind = (col.raw < 2) ? 0
    : Math.min(Math.max(1, Math.ceil(col.raw / 4)), Math.max(1, Math.round(workers * 0.18)));
  var urgent = (col.food < 8 && col.raw >= 1);

  // 闲人现在默认待在 REST（干完活回去歇着），招内勤时两种状态都算闲人
  function idle(x){ return (x.state === ST.SEARCH || x.state === ST.REST) && !x.carry; }

  // 0) 碾种子 —— 兵蚁优先（大颚有力），生种子堆积或者快断粮时才拉小工蚁上
  var qr = this.rooms[0], qlim2 = (qr.r + 5.5) * (qr.r + 5.5);

  for (var gp = 0; gp < 2 && grinders < wantGrind; gp++){
    if (gp === 1 && !(urgent || col.raw > 8 || majors === 0)) break;
    for (k = 0; k < order.length && grinders < wantGrind; k++){
      a = ants[order[k]];
      if (!idle(a)) continue;
      if (gp === 0 && a.caste !== A.CASTE.MAJOR) continue;
      a.state = ST.PROCESS; a.timer = 0; a.grind = 0;
      grinders++;
    }
  }

  // 1) 侍从 —— 最年轻的小工蚁（真实蚂蚁里照顾蚁后的也是年轻工蚁），兵蚁不参与
  for (k = 0; k < order.length && tenders < wantTend; k++){
    a = ants[order[k]];
    if (a.caste === A.CASTE.MAJOR || !idle(a)) continue;
    a.state = ST.ATTEND; a.timer = 0; a.target = null;
    a.orbit = (Math.random() < 0.5) ? 1 : -1;
    tenders++;
  }

  // 2) 育幼 —— 最年轻的小工蚁，兵蚁不参与
  for (k = 0; k < order.length && nurses < wantNurse; k++){
    a = ants[order[k]];
    if (a.caste === A.CASTE.MAJOR || !idle(a)) continue;
    a.state = ST.NURSE; a.target = null; a.timer = 0;
    nurses++;
  }

  // 3) 挖掘 —— 兵蚁优先（大颚有力），不够再从年轻工蚁里补
  for (var pass = 0; pass < 2 && diggers < wantDig; pass++){
    for (k = 0; k < order.length && diggers < wantDig; k++){
      a = ants[order[k]];
      if (!idle(a)) continue;
      // 刚刚挖砸了的（走不到掌子面 / 到了挖不动）先歇一阵。否则每 45 帧就被派回同一件
      // 干不成的活，那只蚂蚁会一直挂在"挖掘"岗位上空转，活儿也一直没人真去干。
      if (a.digCool > 0) continue;
      // 人在蚁后室禁区里（多半是侍从或粮仓边上的）就别派去挖了：它得先走出禁区，
      // 这一路白跑，跑完还挖不着。实测这批蚂蚁每次被派活都要耗掉 900 帧才退回来。
      var adx = a.x - qr.x, ady = a.y - qr.y;
      if (adx * adx + ady * ady < qlim2) continue;
      if (pass === 0 && a.caste !== A.CASTE.MAJOR) continue;
      a.state = ST.DIG; a.digPhase = 0; a.timer = 0; a.digKind = undefined;
      diggers++;
    }
  }

  // 4) 站岗 —— 闲下来的兵蚁去洞口游弋
  if (grinders < wantGrind){                    // 站岗的兵蚁优先去碾种子
    for (k = 0; k < order.length && grinders < wantGrind; k++){
      a = ants[order[k]];
      if (a.state !== ST.GUARD || a.caste !== A.CASTE.MAJOR) continue;
      a.state = ST.PROCESS; a.timer = 0; a.grind = 0;
      grinders++; guards--;
    }
  }
  for (k = order.length - 1; k >= 0 && guards < wantGuard; k--){
    a = ants[order[k]];
    if (a.caste !== A.CASTE.MAJOR || a.carry) continue;
    if (a.state !== ST.SEARCH && a.state !== ST.REST) continue;
    A.toGuard(a); guards++;
  }
  for (k = 0; k < order.length && guards > wantGuard + 1; k++){
    a = ants[order[k]];
    if (a.state !== ST.GUARD) continue;
    A.toSearch(a); guards--;
  }

  // 5) 觅食 <-> 巢内待命 —— 洞口闻到回程蚁的味道就大批出动；老兵先出门，新兵留守
  // 出勤比例。动员的触发条件是**搬运蚁真的把东西带回来了**——
  // 不能用"食物气味飘到洞口"来判断，那等于整巢隔空闻到了食物，
  // 实际应该是侦察蚁先找到、搬回来、其他蚂蚁才被招募出去。
  var minors = workers - majors;
  var lowFood = (col.food + col.raw) < this.storeCap * 0.3;
  // 仓装不下了就别再往回搬——搬回来也是当场倒掉（实测一半的收成就是这么没的）。
  // 真实蚁群也是这样：巢里堆满了，出勤自然就降下来。
  // 「最近有种子因为装不下被倒掉」(spill) 也算满：存粮会被立刻花掉，所以光看
  // food+raw 常常显不出满，蚁群于是一边倒掉收成一边继续派人出去搬，
  // 搬回来的又全变成挖洞的开销（实测已挖格数因此涨了七成）。
  var full = (col.food + col.raw) > this.storeCap * 0.9 || col.spill > 3;
  var share = full ? 0.04 : (col.recruit > 1) ? 0.70 : (lowFood ? 0.16 : 0.06);
  var wantForage = Math.round(minors * share);
  var foragers = 0;
  for (i = 0; i < ants.length; i++){
    var st = ants[i].state;
    if (st === ST.SEARCH || st === ST.RETURN) foragers++;
  }
  // 记下人手够不够：觅食蚁跑累了回到巢口时要据此决定是再出去还是留下歇着。
  // 不记的话它们回来就立刻掉头再走，配额根本管不住（这是之前出勤压不下来的原因）。
  this.overStaffed = foragers > wantForage;

  // 直接征召只补到"基线侦察兵"的水平；超出基线的动员必须靠回巢的搬运蚁挨个报信，
  // 这样动员才是一只只传开的，而不是食物一落地全巢就收到广播。
  var baseWant = Math.round(minors * (lowFood ? 0.16 : 0.06));
  var directWant = Math.min(wantForage, baseWant);
  if (foragers < directWant - 1){                // 留一格滞后，别在临界值上来回抖
    for (k = order.length - 1; k >= 0 && foragers < directWant; k--){   // 从最老的开始派
      a = ants[order[k]];
      if (a.state !== ST.REST || a.caste === A.CASTE.MAJOR) continue;
      if (a.timer < 600) continue;                 // 刚歇下的先让人家歇会儿
      A.toSearch(a); foragers++;
    }
  } else if (foragers > wantForage + 2){
    for (k = 0; k < order.length && foragers > wantForage; k++){        // 先把最年轻的收回来
      a = ants[order[k]];
      if (a.state !== ST.SEARCH || a.carry) continue;
      var d2 = this.fNest.at(a.x | 0, a.y | 0);
      if (d2 >= 0 && d2 < 14){ A.toRest(a); foragers--; }               // 只回收已经到家的
    }
  }
};

// ---- 育幼：卵 → 幼虫（要喂）→ 蛹 → 工蚁 ----
A.Sim.prototype.updateBrood = function(){
  var g = this.grid, col = this.colony, list = col.brood;
  for (var i = list.length - 1; i >= 0; i--){
    var b = list[i];
    b.t++;

    // 兜底：万一幼体落在实心格里，挪到最近的空腔，否则谁也够不着它
    if (!g.passable(b.x | 0, b.y | 0)){
      var fx = b.x | 0, fy = b.y | 0, fixed = false;
      for (var rr = 1; rr <= 4 && !fixed; rr++)
        for (var oy = -rr; oy <= rr && !fixed; oy++)
          for (var ox = -rr; ox <= rr && !fixed; ox++)
            if (g.passable(fx + ox, fy + oy)){ b.x = fx + ox + 0.5; b.y = fy + oy + 0.5; fixed = true; }
    }
    // 只允许落有限的距离：底下被挖穿时，幼体会一路滑到巢底变成谁也够不着的孤儿
    // 卵和幼虫也不受重力：工蚁把它们摆在哪儿就待在哪儿（真实蚁巢里卵幼虫是
    // 被叼着堆放在巢室壁上的，不会自己往下滚）。这里原来会让它们往下沉一小段。

    if (b.stage === 0){
      if (b.t > this.EGG_T){ b.stage = 1; b.t = 0; b.fed = 0; b.hunger = 0; }
    } else if (b.stage === 1){
      // 只有还没吃够的幼虫才会饿：吃够了在等化蛹的不该被饿死
      if (b.fed < this.mealsFor(b)){
        b.hunger++;
        if (b.hunger > this.STARVE){ b.dead = true; list.splice(i, 1); col.starved++; continue; }
      } else b.hunger = 0;
      if (b.t > this.LARVA_T && b.fed >= this.mealsFor(b)){ b.stage = 2; b.t = 0; }
    } else {
      if (b.t > (b.major ? this.MAJOR_PUPA : this.PUPA_T)){
        b.dead = true;
        list.splice(i, 1);
        var baby = new A.Ant(b.x, b.y, undefined, b.major ? A.CASTE.MAJOR : A.CASTE.MINOR);
        A.toRest(baby);
        this.ants.push(baby);
        col.born++;
        if (b.major) col.bornMajor++;
      }
    }
  }
};

// ---- 存粮：把 colony.food / colony.raw 具体化成粮仓地板上的粮堆。
// 每次整堆重算再按差异写回：只堆在"有支撑"的格子上（下面是实土，或下面已经堆了粮），
// 否则粮仓一旦压在别的隧道口上，就会出现悬空的粮堆。----
A.Sim.prototype.syncStore = function(){
  var g = this.grid, col = this.colony, k, i;

  var cap = this.storeCap;
  if (col.food > cap) col.food = cap;
  if (col.food + col.raw > cap){
    var spilled = col.raw - Math.max(0, cap - col.food);
    // 装不下而倒掉的量要记账。粮仓每 40 帧就被截一次，col.food + col.raw 因此
    // 永远显不出"超了"——needStore 就一直不触发，蚁群于是从来不去扩仓，
    // 蚁口被仓容锁死在 120 上下，搬回来的种子有一半直接蒸发。
    col.spill += spilled;
    col.raw = Math.max(0, cap - col.food);
  }

  var nStore = Math.floor(col.food), nSeed = Math.floor(col.raw);

  for (k = 0; k < this.rooms.length; k++){
    var m = this.rooms[k];
    var cells = m.cells;
    if (m.kind === R.REST || m.cap <= 0){
      // 降级过的房间里可能还留着粮堆，清掉，否则会一直挂在那儿
      for (i = 0; i < cells.length; i++){
        var oid = cells[i], ot = g.cells[oid];
        if (ot === T.STORE || ot === T.SEED) g.set(oid % g.w, (oid / g.w) | 0, T.TUNNEL);
      }
      continue;
    }
    var placed = 0;
    for (i = 0; i < cells.length; i++){
      var id = cells[i], x = id % g.w, y = (id / g.w) | 0;
      var cur = g.cells[id];
      if (cur !== T.TUNNEL && cur !== T.STORE && cur !== T.SEED) continue;

      var want = T.TUNNEL;
      if ((nStore > 0 || nSeed > 0) && placed < m.cap){
        var below = g.get(x, y + 1);
        var okHere = (below === T.SOIL || below === T.STONE);
        if (!okHere && (below === T.STORE || below === T.SEED)){
          // 往上垒的时候要求左右至少一边有依托，否则会长成一根孤零零的细柱
          var lt = g.get(x - 1, y), rt = g.get(x + 1, y);
          okHere = (lt === T.SOIL || lt === T.STONE || lt === T.STORE || lt === T.SEED) ||
                   (rt === T.SOIL || rt === T.STONE || rt === T.STORE || rt === T.SEED);
        }
        if (okHere){
          if (nStore > 0){ want = T.STORE; nStore--; }
          else { want = T.SEED; nSeed--; }
          placed++;
        }
      }
      if (cur !== want) g.set(x, y, want);
    }
  }
};

// ---- 一帧 ----
A.Sim.prototype.step = function(){
  this.tick++;
  var ants = this.ants, i;
  for (i = 0; i < ants.length; i++) A.updateAnt(this, ants[i]);

  // 成虫的口粮不在这里扣——蚂蚁要亲自跑一趟粮仓（见 ants.js 的 ST.EAT）。
  for (var si = 0; si < this.shafts.length; si++) if (this.shafts[si].busy > 0) this.shafts[si].busy--;
  this.colony.spill *= 0.999;
  if (this.tick % A.PH.INTERVAL === 0) this.phero.step(this);
  this.updateBrood();
  if (this.tick % 45 === 0) this.assignJobs();
  if (this.tick % 40 === 0) this.syncStore();
  if (this.tick % 20 === 0) this.settleFood();
  if (this.tick % 60 === 0 || this.terrainDirty) this.refreshTerrain();
  if (this.colony.food < 0) this.colony.food = 0;
  this.colony.recruit *= 0.999;      // 招募热度会淡忘：约 40 秒后回到不动员状态
};

A.Sim.prototype.stats = function(){
  var col = this.colony, eggs = 0, larvae = 0, pupae = 0, i;
  for (i = 0; i < col.brood.length; i++){
    var s = col.brood[i].stage;
    if (s === 0) eggs++; else if (s === 1) larvae++; else pupae++;
  }
  var majors = 0, guards = 0, tenders = 0;
  for (i = 1; i < this.ants.length; i++){
    if (this.ants[i].caste === A.CASTE.MAJOR) majors++;
    if (this.ants[i].state === ST.GUARD) guards++;
    if (this.ants[i].state === ST.ATTEND) tenders++;
  }
  var gran = 0, rest = 0;
  for (i = 1; i < this.rooms.length; i++){
    if (this.rooms[i].kind === R.GRANARY) gran++;
    else if (this.rooms[i].kind === R.REST) rest++;
  }
  return {
    ants: this.ants.length - 1, majors: majors, guards: guards, tenders: tenders,
    queenFood: this.queen ? Math.floor(this.queen.reserve) : 0,
    eggs: eggs, larvae: larvae, pupae: pupae,
    food: Math.floor(col.food), raw: Math.floor(col.raw), cap: this.storeCap,
    growth: this.growth,
    ground: this.foodCells.size,
    dug: this.grid.dug,
    granary: gran, rest: rest,
    day: Math.floor(this.tick / this.DAY) + 1
  };
};

})();
