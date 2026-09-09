/* save.js — 存档 / 读档 / 离线追赶
   桌宠必须能续上：按现实发育速度一只蚂蚁要 40 分钟，关掉就没了显然不行。

   存的东西：地形格子、地表高度、巢室、蚂蚁、幼体、蚁群计数、tick、生长速度。
   不存的：信息素场（几秒就重新扩散出来）、距离场和巢室格子清单（读档后重算）、
   地面食物索引（从地形格子里扫一遍就有）。 */
(function(){
'use strict';
var A = window.AntSim;

A.SAVE_KEY = 'antnest.save.v1';

// ---- 二进制 <-> base64 ----
function b64(u8){
  var s = '', chunk = 0x8000;
  for (var i = 0; i < u8.length; i += chunk)
    s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  return btoa(s);
}
function unb64(str){
  var bin = atob(str), u8 = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

// 蚂蚁按固定顺序存成数字数组，比存对象小很多
function antOut(a){
  return [a.x, a.y, a.a, a.state, a.caste, a.carry, a.age, a.timer,
          a.digLeft, a.digPhase, a.tx, a.ty, a.gait, a.grind, a.goal, a.reserve || 0];
}
function antIn(r){
  var a = new A.Ant(r[0], r[1]);
  a.a = r[2]; a.state = r[3]; a.caste = r[4]; a.carry = r[5]; a.age = r[6];
  a.timer = r[7]; a.digLeft = r[8]; a.digPhase = r[9]; a.tx = r[10]; a.ty = r[11];
  a.gait = r[12]; a.grind = r[13]; a.goal = r[14];
  a.reserve = r[15] || 0;          // 旧存档没有这项，按 0 处理
  a.target = null;                       // 读档后重新分配，省得存引用
  return a;
}
function broodOut(b){ return [b.x, b.y, b.stage, b.t, b.fed, b.hunger, b.major ? 1 : 0, b.fall]; }
function broodIn(r){
  var b = A.newBrood(r[0], r[1], !!r[6]);
  b.stage = r[2]; b.t = r[3]; b.fed = r[4]; b.hunger = r[5]; b.fall = r[7];
  return b;
}

A.Sim.prototype.serialize = function(){
  var g = this.grid, c = this.colony;
  return {
    v: 1,
    at: Date.now(),
    w: g.w, h: g.h,
    tick: this.tick,
    growth: this.growth,
    targetPop: this.targetPop,
    shafts: this.shafts.map(function(s){
      return { x: s.x, bx: s.bx, by: s.by, top: s.top };
    }),
    dug: g.dug,
    cells: b64(g.cells),
    tint: b64(g.tint),
    surface: b64(new Uint8Array(g.surface.buffer.slice(0))),
    nest: { x: this.nest.x, y: this.nest.y },
    entrance: { x: this.entrance.x, y: this.entrance.y },
    rooms: this.rooms.map(function(m){ return [m.x, m.y, m.r, m.kind]; }),
    colony: {
      // 蚂蚁嘴里叼着的那点粮存档时算回仓里，否则每次存读都会凭空少几份
      food: c.food + this.ants.reduce(function(t, a){ return t + (a.load || 0); }, 0),
      raw: c.raw, recruit: c.recruit, hauled: c.hauled,
      born: c.born, bornMajor: c.bornMajor, starved: c.starved,
      brood: c.brood.map(broodOut)
    },
    ants: this.ants.map(antOut)
  };
};

A.Sim.prototype.restore = function(d){
  if (!d || d.v !== 1) return false;
  var g = this.grid;
  if (d.w !== g.w || d.h !== g.h) return false;      // 网格尺寸变了就别硬读

  g.cells.set(unb64(d.cells));
  g.tint.set(unb64(d.tint));
  var sb = unb64(d.surface);
  new Uint8Array(g.surface.buffer).set(sb);
  g.dug = d.dug || 0;
  g.dirty.length = 0;
  g.dirtyFlag.fill(0);
  g.fullRedraw = true;

  this.tick = d.tick || 0;
  this.setGrowth(d.growth || 1);
  this.targetPop = d.targetPop || 90;
  if (d.shafts && d.shafts.length){
    this.shafts = d.shafts.map(function(s){
      return { x: s.x, bx: s.bx, by: s.by, top: (s.top === undefined ? s.by : s.top), busy: 0 };
    });
  }
  this.nest = { x: d.nest.x, y: d.nest.y };
  this.entrance = { x: d.entrance.x, y: d.entrance.y };

  this.rooms = d.rooms.map(function(r){
    return { x: r[0], y: r[1], r: r[2], kind: r[3], cells: [], cap: 0, filled: 0, support: 0 };
  });

  this.ants = d.ants.map(antIn);
  this.queen = null;
  for (var i = 0; i < this.ants.length; i++)
    if (this.ants[i].state === A.ST.QUEEN){ this.queen = this.ants[i]; break; }
  if (!this.queen){                                   // 兜底：存档里没蚁后就补一只
    this.queen = new A.Ant(this.nest.x, this.nest.y, A.ST.QUEEN);
    this.ants.push(this.queen);
  }

  var c = d.colony;
  this.colony = {
    food: c.food, raw: c.raw || 0, recruit: c.recruit || 0, brood: c.brood.map(broodIn),
    hauled: c.hauled || 0, born: c.born || 0, bornMajor: c.bornMajor || 0,
    starved: c.starved || 0
  };

  // 地面食物索引从地形里重扫，保证和格子一致
  this.foodCells = new Set();
  for (i = 0; i < g.cells.length; i++)
    if (g.cells[i] === A.T.FOOD) this.foodCells.add(i);

  this.phero.clear();                                 // 信息素几秒就重新扩散出来
  this.terrainDirty = true;
  this.refreshTerrain();
  return true;
};

// ---- localStorage 读写 ----
A.saveGame = function(sim){
  try {
    localStorage.setItem(A.SAVE_KEY, JSON.stringify(sim.serialize()));
    return true;
  } catch (e){
    return false;                                      // 配额满了之类，静默失败
  }
};

A.loadGame = function(sim){
  var raw;
  try { raw = localStorage.getItem(A.SAVE_KEY); } catch (e){ return null; }
  if (!raw) return null;
  var d;
  try { d = JSON.parse(raw); } catch (e){ return null; }
  if (!sim.restore(d)) return null;
  return d.at || Date.now();
};

A.clearSave = function(){
  try { localStorage.removeItem(A.SAVE_KEY); } catch (e){}
};

// ---- 离线追赶 ----
// 关掉一段时间再打开，蚁群应该已经继续活动过了。但真跑完几小时的模拟要几分钟，
// 所以按"墙钟预算"分块跑：跑到追平、或者花掉 budgetMs 就停，并如实告诉玩家追了多少。
A.catchUp = function(sim, elapsedMs, budgetMs, onProgress, onDone){
  var target = Math.floor(elapsedMs / 1000 * 60);      // 1× 速度下 60 帧 = 1 秒
  if (target < 60){ onDone(0, 0); return; }
  var done = 0, t0 = Date.now();
  function chunk(){
    var start = Date.now();
    while (done < target && Date.now() - start < 24){  // 每块最多 24ms，留出刷新的空档
      for (var i = 0; i < 60 && done < target; i++){ sim.step(); done++; }
    }
    var spent = Date.now() - t0;
    if (done >= target || spent >= budgetMs){ onDone(done, target); return; }
    onProgress(done / target);
    requestAnimationFrame(chunk);
  }
  requestAnimationFrame(chunk);
};

})();
