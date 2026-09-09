/* ants.js — 蚂蚁个体与行为状态机 */
(function(){
'use strict';
var A = window.AntSim, T = A.T;

A.ST = { SEARCH:0, RETURN:1, DIG:2, NURSE:3, QUEEN:4, REST:5, GUARD:6, PROCESS:7, ATTEND:8, REPORT:9, EAT:10 };

// 品级：小工蚁 / 大工蚁（兵蚁）
A.CASTE = { MINOR:0, MAJOR:1 };
var ST = A.ST;

A.CFG = {
  SPEED: 0.21,
  DIG_SPEED: 0.13,
  QUEEN_SPEED: 0.03,
  WANDER: 0.42,
  SENSE: 2.6,
  SCENT_STRONG: 12,                // 高于这个浓度才算"真有食物在附近"，路径素达不到
  DIG_COST: 0.09,                  // 每挖进 1 格消耗的存粮
  DROP_RANGE: 4.5,
  NEST_ROAM: 26,                   // 巢内待命蚁的活动半径
  EXPLORE_MAX: 2600,               // 找不到东西多久后回巢歇一会
  GOAL_MIN: 20, GOAL_SPAN: 52,     // 每趟外出的搜索半径（别超过巢到地图边的距离）
  LEASH: 78,
  MAJOR_SPEED: 0.86,               // 兵蚁笨重，走得慢
  MAJOR_DIG: 1.45,                 // 但大颚有力，挖得快
  GUARD_RADIUS: 15,                // 兵蚁在离洞口这么远的范围内游弋
  GRIND_MAJOR: 55,                 // 兵蚁碾碎 1 份种子要多少帧
  GRIND_MINOR: 150,                // 小工蚁大颚弱，慢得多
  RETINUE_R: 2.4,                  // 侍从蚁围着蚁后多近
  TROPH_TICKS: 240,                // 每隔多久做一次交哺（喂蚁后）
  QUEEN_RESERVE: 14,               // 蚁后自己能存多少口粮
  ATTEND_SHIFT: 3200               // 侍从蚁换班间隔，别老是同几只
};
var C = A.CFG;

// 让蚂蚁重新出门觅食，并随机指定这趟要走多远（防止全挤在洞口）
A.toSearch = function(ant){
  ant.state = A.ST.SEARCH;
  ant.timer = 0;
  ant.recruitCut = 0;
  ant.grind = 0;
  ant.target = null;
  ant.spot = null;
  // 出门先选一个方向和一个"走多远"，之后沿地表朝那儿走。
  // 不能用距离场上坡来决定地面方向——洞口正上方的天空距离值最大，
  // 蚂蚁会一直想往天上爬，结果在洞口原地蹦。
  ant.dir = (Math.random() < 0.5) ? -1 : 1;
  ant.wp = null;
  ant.arrived = false;
  ant.goal = A.CFG.GOAL_MIN + Math.random() * A.CFG.GOAL_SPAN;
};

// 干完一件事之后的默认去向：回巢歇着。
// 以前这里一律 toSearch，等于每完成一个任务就自动派出去觅食一趟——
// 这是"全巢蚂蚁一直在跑"的根本原因。真实蚁群是有活才出动。
A.toIdle = function(ant){
  ant.state = A.ST.REST;
  ant.timer = 0;
  ant.target = null;
  ant.grind = 0;
  ant.spot = null;                 // 重新挑落脚点
};

// 转为巢内待命：在巢里晃悠、等着被招募
// 兵蚁闲下来去洞口站岗，而不是回憩息室睡觉
A.toGuard = function(ant){
  ant.state = A.ST.GUARD;
  ant.timer = 0;
  ant.target = null;
};

A.toRest = function(ant){
  ant.state = A.ST.REST;
  ant.timer = 0;
  ant.target = null;
  ant.spot = null;
};

A.Ant = function(x, y, state, caste){
  this.x = x; this.y = y;
  this.caste = caste || A.CASTE.MINOR;
  this.a = Math.random() * 6.283;
  this.state = state === undefined ? ST.SEARCH : state;
  this.carry = 0;
  this.stuck = 0;
  this.age = 0;
  this.timer = 0;
  this.digLeft = 0;
  this.digPhase = 0;
  this.tx = 0; this.ty = 0;
  this.target = null;
  this.goal = C.GOAL_MIN + Math.random() * C.GOAL_SPAN;
  this.gait = 0;                   // 累计行进距离，画腿的摆动相位用
  this.grind = 0;                  // 碾种子的进度
  this.reserve = 0;                // 蚁后专用：侍从喂进来的口粮
  this.throne = null;              // 蚁后专用：坐定的位置
  this.orbit = (Math.random() < 0.5) ? 1 : -1;
  this.slot = Math.random() * 6.283;   // 侍从在蚁后身边的固定方位
  this.spot = null;                    // 待命蚁的落脚点
  this.spins = 0;                      // 连续几轮原地打转
  this.stall = 0;                      // 挖掘时连续几帧没进展
  this.digCool = 0;                    // 挖掘失败后的冷却，防止被反复派去干不成的活
  this.wob = 0;                        // 平滑游走的当前转向偏置
  this.load = 0;                       // 叼在嘴里的巢内存粮（喂幼虫/喂蚁后/自己吃）
  this.hunger = 0;                     // 成虫自己的饥饿计时
  this.wside = 0;                      // 楔住时朝哪一边蹭
  this.navCell = -1; this.navKey = -1; this.navRes = null; this.navT = -99;  // 按格缓存的寻路方向
  this.scCell = -1;  this.scRes = null;                      // 按格缓存的气味方向
  this.wp = null;                      // 巡逻/觅食的下一个落点（巡逻蚁始终有地方要去）
  this.reportLeft = 0;
  this.noMate = 0;                     // 报信时连续多少帧一个待命蚁都没看见
  this.troph = A.CFG.TROPH_TICKS;      // 侍从距离下一口交哺还有多久
  this.arrived = false;
  this.lastX = undefined;
  this.stuckX = undefined; this.stuckY = undefined; this.climb = 0;
};

function steer(ant, target, k){
  var d = target - ant.a;
  while (d > Math.PI) d -= 6.283185;
  while (d < -Math.PI) d += 6.283185;
  ant.a += d * k;
}
A.steer = steer;

// 累计实际走过的距离，供渲染画步态
function tryMove(g, ant, sp){
  var ox = ant.x, oy = ant.y;
  var ok = moveStep(g, ant, sp);
  var dx = ant.x - ox, dy = ant.y - oy;
  ant.gait += Math.sqrt(dx * dx + dy * dy);
  return ok;
}

// 两点之间有没有被土挡住。报信蚁靠它筛掉"隔着一堵墙的同伴"——
// 直线朝那种同伴走是走不到的，会贴着墙磨到超时。
function clearLine(g, x0, y0, x1, y1){
  var dx = x1 - x0, dy = y1 - y0;
  var steps = (Math.sqrt(dx * dx + dy * dy) * 0.7) | 0;
  if (steps < 1) return true;
  if (steps > 24) steps = 24;
  for (var s = 1; s < steps; s++){
    var t = s / steps;
    if (!g.passable((x0 + dx * t) | 0, (y0 + dy * t) | 0)) return false;
  }
  return true;
}

// 这一列的"可走地面"在哪：从蚂蚁头顶 2 格开始往下找第一格「空、且脚下是实地」。
// 返回的是蚂蚁站上去之后的 y。找不到（脚下是深洞/竖井）就返回 null。
function groundY(g, col, fromY){
  // 起点要取"蚂蚁头顶 2 格"和"地形顶上 3 格"里更低的那个。
  // 只从蚂蚁当前高度往下扫是不行的：没有重力之后，一旦有蚂蚁被推到比扫描范围
  // 还高的地方（比如朝上的兜底转向），它就再也贴不回地面，只会一路飘到世界顶上
  // ——实测 72 只里有 52 只糊在天花板上，y = -0.95。
  var y = (fromY | 0) - 2;
  var s = g.surface[col] - 3;
  if (y < s) y = s;
  if (y < 0) y = 0;
  for (var k = 0; k < 20; k++, y++){
    if (y + 1 >= g.h) break;
    if (g.get(col, y) === T.SKY && !g.passable(col, y + 1)) return y + 0.5;
  }
  // 扫不到就退回这一列的地形高度：洞口那几列脚下是竖井（TUNNEL，不是实土），
  // 上面那个判据永远不成立。退回地形高度等于让蚂蚁站在洞口沿上，它照样能走下去。
  return g.surface[col] - 0.5;
}

// 撞墙时先沿墙滑动 —— 蚂蚁因此会翻过地表起伏、贴着隧道壁爬
function moveStep(g, ant, sp){
  if (ant.caste === A.CASTE.MAJOR) sp *= C.MAJOR_SPEED;
  var nx = ant.x + Math.cos(ant.a) * sp;
  var ny = ant.y + Math.sin(ant.a) * sp;
  if (g.passable(nx | 0, ny | 0)){ ant.x = nx; ant.y = ny; ant.stuck = 0; ant.wside = 0; return true; }

  // 地表行走：沿着地形轮廓走过去。
  // 以前这里是"抬腿上台阶"，配合 gravity 的下落，在斜坡和小坑里会变成一上一下的弹跳：
  // 撞壁被抬高 1~2 格 → 没有墙可攀就掉回来 → 再撞再抬。位移几乎为零，朝向却被
  // 每帧重新拧一次，屏幕上就是一只蚂蚁在原地打转（实测这是"打转"最大的一个来源，
  // 而且因为抬腿这条路算"移动成功"，撞墙计数是 0，从统计上完全看不出来）。
  if (g.get(ant.x | 0, ant.y | 0) === T.SKY){
    var col = nx | 0;
    if (col >= 0 && col < g.w){
      var gy = groundY(g, col, ant.y);
      if (gy !== null && gy < ant.y + 4 && gy > ant.y - 3.5){
        // 下坡限速走下去，不是掉下去。但限速出来的那个中间高度**必须自己也是空的**——
        // 少了这道检查会把蚂蚁塞进土里（它和目标之间隔着几格实土），
        // 蚂蚁就此埋在地下动弹不得，全巢的撞墙率会从 0% 飙到 98%。
        var ny2 = (gy > ant.y) ? (gy < ant.y + 0.6 ? gy : ant.y + 0.6) : gy;
        if (g.passable(col, ny2 | 0)){
          ant.x = nx; ant.y = ny2;
          ant.stuck = 0; ant.wside = 0; return true;
        }
      }
    }
  }

  // 沿墙滑动：只算部分成功，stuck 继续累加，避免在墙角原地抖动
  if (g.passable(nx | 0, ant.y | 0)){ ant.x = nx; ant.stuck++; }
  else if (g.passable(ant.x | 0, ny | 0)){ ant.y = ny; ant.stuck++; }
  else {
    // 完全楔住了。朝固定的一侧慢慢转出去——同一次楔住只朝一边转，看着像在沿墙找出口。
    // 试过"每帧挑离当前朝向最近的可走方向"，更糟：八个方向是 45° 一档的，
    // 最优档会随着蚂蚁的微小抖动来回跳，转得比乱转还凶。
    ant.stuck += 2;
    if (!ant.wside) ant.wside = (Math.random() < 0.5) ? 1 : -1;
    ant.a += ant.wside * 0.30;
  }

  if (ant.stuck > 60){ ant.stuck = 0; ant.wside = 0; ant.a += Math.PI * (0.6 + Math.random() * 0.8); }
  return false;
}

// 蚂蚁不受重力。真实的蚂蚁靠爪垫和钩爪，停在垂直壁面上毫无问题，大头蚁在实际观察里
// 甚至更爱倒挂在巢室天花板上。这个世界里会往下掉的只有食物（那个由 settleFood 管）。
// 这里只做一件事：**贴地**——地表以上的蚂蚁始终踩在地形轮廓上，不是往下"落"。
// 区别很要紧：下落会和"爬台阶"打架，蚂蚁在斜坡和小坑里一上一下地弹，看着就是原地打转。
// 蚁后是唯一的例外：她几乎不动，让她慢慢坐到巢室地板上。
// 游走的朝向抖动必须**有惯性**。以前是每帧独立加一个随机量（WANDER 0.42），
// 那不是"随机走"，是原地抽搐：120 帧能累计转 12 弧度，屏幕上就是一只蚂蚁在打转。
// 这里让抖动量自己带阻尼地漂移，走出来是平滑的弧线，累计转角小一个数量级。
function wander(ant, amt){
  ant.wob = ant.wob * 0.93 + (Math.random() - 0.5) * amt * 0.09;
  ant.a += ant.wob;
}

function idleStep(g, ant, chance, sp){
  if (Math.random() < chance){
    ant.a += (Math.random() - 0.5) * 1.7;
    tryMove(g, ant, sp);
  }
  gravity(g, ant);
}

function gravity(g, ant){
  var cx = ant.x | 0, cy = ant.y | 0;
  if (ant.state === A.ST.QUEEN){
    if (g.passable(cx, (ant.y + 0.9) | 0)) ant.y += 0.03;
    return;
  }
  if (g.get(cx, cy) !== T.SKY) return;              // 巢内：贴着壁面、天花板都行
  // 地表以上：直接踩在这一列的地形轮廓上。不能加距离上限——加了的话，
  // 刚出洞口的蚂蚁会悬在半空、贴着土动不了（实测全巢撞墙率会飙到 98%）。
  // 洞口那几列扫不到"空格+脚下实土"，返回 null，蚂蚁于是能顺着竖井走下去。
  var gy = groundY(g, cx, ant.y);
  if (gy !== null && gy > ant.y) ant.y = gy;
}

// 从粮堆的**表面**拿，不从底下抽。
// 从底下抽走一格，上面整摞都得往下塌一格，而食物每 20 帧才落 1 格——
// 于是整堆食物在屏幕上一格一格地慢慢蠕动，看着像食物自己在动。
// 实测"自己往下掉"的次数是"被搬走"的 5~6 倍，绝大部分动静都是这么来的。
function foodNearby(g, ant){
  var cx = ant.x | 0, cy = ant.y | 0, best = null, bestSc = -9;
  for (var dy = -1; dy <= 1; dy++)
    for (var dx = -1; dx <= 1; dx++){
      var x = cx + dx, y = cy + dy;
      if (g.get(x, y) !== T.FOOD) continue;
      // 头顶没有食物 = 它在堆的表面，拿走不会引起塌方；同样条件下取更高的那格
      var sc = (g.get(x, y - 1) !== T.FOOD ? 10 : 0) - y * 0.01;
      if (sc > bestSc){ bestSc = sc; best = { x: x, y: y }; }
    }
  return best;
}

// 转身是有速度上限的。蚂蚁不可能一秒转十圈——实测有蚂蚁每帧转 0.51 弧度
// （2 秒转了 61 弧度，接近 10 圈），那是"目标方向逐帧翻转"叠加转向力的结果。
// 与其去堵每一个会让方向翻转的地方（距离场并列最优、气味平台、被地形弹回来……），
// 不如把这条本来就该有的物理约束加上：一帧最多转这么多。
// 它同时也起了阻尼作用——方向再怎么抖，蚂蚁也来不及跟着抖。
var MAX_TURN = 0.16;

A.updateAnt = function(sim, ant){
  var a0 = ant.a;
  updateAntInner(sim, ant);
  var d = ant.a - a0;
  while (d > Math.PI) d -= 6.283185;
  while (d < -Math.PI) d += 6.283185;
  if (d > MAX_TURN) ant.a = a0 + MAX_TURN;
  else if (d < -MAX_TURN) ant.a = a0 - MAX_TURN;
};

function updateAntInner(sim, ant){
  var g = sim.grid, ph = sim.phero, col = sim.colony;
  ant.age++;
  ant.a = ant.a % 6.283185;
  if (ant.digCool > 0) ant.digCool--;

  // 成虫自己也要吃饭，而且得**亲自去粮仓吃**。
  // 以前是每帧从 col.food 里扣一点点（(工蚁数)/UPKEEP），没有任何蚂蚁经手——
  // 屏幕上就是粮堆自己在变少。现在饿到点了就撂下活跑一趟粮仓。
  ant.hunger++;
  if (ant.state !== ST.QUEEN && ant.state !== ST.EAT && ant.state !== ST.RETURN &&
      ant.hunger > sim.UPKEEP && col.food > 3){
    if (ant.load > 0){ col.food += ant.load; ant.load = 0; }
    ant.state = ST.EAT; ant.timer = 0;
  }

  // 兜底：掉进了距离场覆盖不到的格子。
  // 场只沿"走得到"的格子扩散，但蚂蚁会被重力"掉"进坑里——落点可能是走不进去的，
  // 于是所有寻路都失效，蚂蚁只剩噪声在原地乱动。这时先一路往上爬出去。
  if (ant.state !== ST.QUEEN && sim.fNest.at(ant.x | 0, ant.y | 0) < 0){
    var eci = (ant.x | 0) < 0 ? 0 : ((ant.x | 0) >= g.w ? g.w - 1 : (ant.x | 0));
    if ((ant.y | 0) > g.surface[eci]){
      // 在地下被关住了：多半是挖掘蚁给自己挖出来一个只剩斜口相连的兜，
      // 场到不了那儿。往上爬是没用的（头顶就是土），只会在坑里原地打转——
      // 这正是"兵蚁挖个坑把自己卡在里面"的样子。真蚂蚁会直接挖出去，我们也这么做。
      steer(ant, Math.atan2(sim.nest.y - ant.y, sim.nest.x - ant.x), 0.26);
      ant.a += (Math.random() - 0.5) * 0.28;
      var ehx = ant.x + Math.cos(ant.a) * 1.6, ehy = ant.y + Math.sin(ant.a) * 1.6;
      if (g.get(ehx | 0, ehy | 0) !== T.STONE) A.disc(g, ehx, ehy, 1.15, T.TUNNEL, true);
      else ant.a += (Math.random() < 0.5 ? 1 : -1) * 0.9;
      if ((sim.tick & 15) === 0) sim.terrainDirty = true;   // 别每帧都重算距离场
      tryMove(g, ant, C.DIG_SPEED);
      return;
    }
    // 地表以上：往地面方向走，不能往上爬。
    // 这条兜底原来是写死的"向上"（当初是给"掉进地表小坑"用的），
    // 去掉重力之后就成了一台升降机：蚂蚁被它一路推到世界顶上再也下不来
    // ——实测 72 只里有 52 只糊在天花板。现在按它在地形上方还是下方来决定方向。
    var esy = g.surface[eci];
    steer(ant, ((ant.y < esy) ? Math.PI / 2 : -Math.PI / 2) + (Math.random() - 0.5) * 1.1, 0.30);
    tryMove(g, ant, C.SPEED);
    gravity(g, ant);
    return;
  }

  switch (ant.state){

    // ---- 蚁后：真实的蚁后几乎不动，找个位置坐定就不挪窝了。
    // 她不再直接花巢里的存粮，而是吃侍从蚁交哺喂进来的口粮——
    // 所以"有没有蚂蚁照顾她"直接决定了她还产不产卵。----
    case ST.QUEEN: {
      // 落到巢室地板上之后把这儿定成"王座"，之后就基本不动了
      if (!ant.throne){
        if (ant.age > 90) ant.throne = { x: ant.x, y: ant.y };
        tryMove(g, ant, C.QUEEN_SPEED);
      } else {
        var tdx = ant.throne.x - ant.x, tdy = ant.throne.y - ant.y;
        var td2 = tdx * tdx + tdy * tdy;
        if (td2 > 30){
          ant.throne = null;                      // 被挖塌了之类，重新找地方坐
        } else if (td2 > 1.3){
          steer(ant, Math.atan2(tdy, tdx), 0.14);
          tryMove(g, ant, C.QUEEN_SPEED);
        } else if (Math.random() < 0.015){
          ant.a += (Math.random() - 0.5) * 0.9;   // 偶尔转个身，不是雕像
          tryMove(g, ant, C.QUEEN_SPEED * 0.35);
        }
      }
      gravity(g, ant);

      ant.timer++;
      // 存粮见底就先别产了——再产只会让已经在的幼虫抢不到吃的。
      // 蚁口设得很大时，收粮本来就跟不上，这一条能把饿死压回 0。
      var damp = (col.food > 3) ? sim.layDamp(sim.ants.length) : 0;
      if (damp > 0 && ant.reserve >= sim.EGG_COST && ant.timer > sim.EGG_CD / damp &&
          col.brood.length < 3 + sim.ants.length * 0.4){
        ant.reserve -= sim.EGG_COST;
        ant.timer = 0;
        // 必须产在空腔里：贴着巢室边缘产卵会把卵直接埋进土里，那只卵就永远够不着了
        var ex = ant.x + (Math.random() - 0.5) * 3, ey = ant.y;
        if (!g.passable(ex | 0, ey | 0)){ ex = ant.x; ey = ant.y; }
        col.brood.push(A.newBrood(ex, ey, sim.wantMajorEgg()));
      }
      return;
    }

    // ---- 觅食 ----
    case ST.SEARCH: {
      var f = foodNearby(g, ant);
      if (f){
        g.set(f.x, f.y, f.y < g.surface[f.x] ? T.SKY : T.TUNNEL);
        sim.foodCells.delete(g.idx(f.x, f.y));
        ant.carry = 1;
        ant.state = ST.RETURN;
        ant.timer = 0;
        ant.a += Math.PI;
        return;
      }
      ant.timer++;

      // 兜底：一直没挪窝就说明卡住了（多半掉进地表的坑）。
      // 临时改用不受限的梯度——蚂蚁本来就会爬墙，让它顺着墙爬出去。
      // 用 age 而不是 timer 来定这个 300 帧的节拍：timer 每次被招募都会清零，
      // 而报信蚁会不停地把同一只蚂蚁叫起来，于是这个兜底一次也轮不到。
      if ((ant.age % 300) === 0){
        if (Math.abs(ant.x - (ant.stuckX === undefined ? ant.x + 99 : ant.stuckX)) < 2 &&
            Math.abs(ant.y - (ant.stuckY === undefined ? ant.y + 99 : ant.stuckY)) < 2){
          ant.climb = 260;                       // 接下来一段时间不挑“站得住”的格子
          ant.arrived = true;                    // 也别再往外挤了
          // 连着三轮（约 900 帧）都没挪窝：这地方就是出不去，多半是卡在洞口边上
          // 那道窄脊，掉进洞里又爬出来。别再原地打转了，回巢里歇着。
          if (++ant.spins >= 3){ ant.spins = 0; A.toIdle(ant); return; }
        } else ant.spins = 0;
        ant.stuckX = ant.x; ant.stuckY = ant.y;
      }
      if (ant.climb > 0) ant.climb--;

      var cx = ant.x | 0, cy = ant.y | 0;
      var scent = ph.pick(ph.food, ant, C.SENSE);
      // 脚下这一格的气味浓度。只有"前方明显比脚下浓"才算闻到了方向——
      // 食物吃完之后路径素会留下一片浓度差不多的平台，在平台上采样的 7 个方向
      // 值几乎一样，全靠 1e-4 的随机项分胜负，蚂蚁于是每格换一个朝向，
      // 在原地翻来翻去（实测这一条占了所有"打转"的九成）。
      var scentHere = g.passable(cx, cy) ? ph.food[g.idx(cx, cy)] : 0;
      var scentUp = scent.found && scent.v > scentHere + 0.30;
      var dn = sim.fNest.at(cx, cy);
      var underground = g.get(cx, cy) !== T.SKY;

      if (ant.timer > C.EXPLORE_MAX){
        ant._br=1;
        // 空手而归的会把"外面有货"这个消息冲淡一点。没有这个负反馈，招募只会随时间
        // 慢慢衰减，于是外面早就没东西了、全巢还有七成蚂蚁在外面瞎转——
        // 既不符合"大部分蚂蚁不动"，也让碾种、育幼没人干。
        if (!ant.recruitCut){ ant.recruitCut = 1; col.recruit = Math.max(0, col.recruit - 0.6); }
        // 找累了，顺着"到巢距离"下坡回家，让分工重新安排
        var back = ant.climb > 0 ? sim.fNest.pick(ant, true) : sim.fNest.pickGround(ant, true);
        if (back.found) steer(ant, back.a, 0.30);
        if (dn >= 0 && dn < 8){
          if (sim.overStaffed) A.toRest(ant);   // 用不着这么多人手，留下歇着
          else A.toSearch(ant);
        }
        ant.a += (Math.random() - 0.5) * 0.25;
      } else if (underground && !(scentUp && scent.v > C.SCENT_STRONG)){
        ant._br=2;
        // 在地下：先出洞。只有闻到浓度很高（=真有食物在旁边）才留下
        var out = ant.climb > 0 ? sim.fExit.pick(ant, true) : sim.fExit.pickGround(ant, true);
        if (out.found) steer(ant, out.a, 0.30);
        ant.a += (Math.random() - 0.5) * 0.34;
      } else if (scentUp && scent.v > 0.08){
        ant._br=3;
        // 闻到味道：顺着浓度爬上去
        steer(ant, scent.a, 0.38);
        ant.a += (Math.random() - 0.5) * 0.22;
      } else if (!ant.arrived && Math.abs(ant.x - sim.nest.x) < ant.goal * 0.8){
        ant._br=4;
        // 出了洞但还不够远：朝一个确定的落点走过去。
        // 以前这里是"顺着到巢距离上坡"，在地表上极易形成两格之间的极限环：
        // A 格说往右、B 格说往左，蚂蚁每帧被拧一次，实测有蚂蚁 2 秒转了 61 弧度。
        // 出门本来就该是"朝那个方向走多远"，用落点表达最直接，也不会翻。
        if (!ant.wp){
          ant.wp = { x: sim.nest.x + ant.dir * ant.goal };
          if (ant.wp.x < 6) ant.wp.x = 6;
          else if (ant.wp.x > g.w - 6) ant.wp.x = g.w - 6;
        }
        steer(ant, ant.wp.x > ant.x ? 0 : Math.PI, 0.30);
        wander(ant, 0.26);
        if (Math.abs(ant.x - ant.wp.x) < 3){ ant.arrived = true; ant.wp = null; }
      } else {
        ant._br=5;
        // 到达搜索半径：巡到下一个落点去。巡逻蚁是"一直在走"的，不会停下、也不会打转，
        // 所以这里必须给它一个真实的去处；以前只有"朝向 + 每帧随机噪声"，
        // 转向力(0.16)还压不过噪声(0.42)，看上去就是在原地乱颤。
        if (!ant.wp || Math.abs(ant.x - ant.wp.x) < 2.5){
          // 下一个落点要**大概率顺着原来的方向**。各 50% 随机选边的话，蚂蚁走到落点
          // 就有一半概率掉头走回来，两秒里来回两趟、净位移接近零——那就是在原地转圈。
          // 巡逻应该是长长的来回扫，不是每十几格换一次主意。
          if (Math.random() < 0.22) ant.dir = -ant.dir;
          var span = 12 + Math.random() * 20;
          var wx = ant.x + ant.dir * span;
          var lim = sim.nest.x + (wx > sim.nest.x ? C.LEASH : -C.LEASH);
          if ((wx - sim.nest.x) * (lim - sim.nest.x) > 0 &&
              Math.abs(wx - sim.nest.x) > Math.abs(lim - sim.nest.x)) wx = lim;
          if (wx < 6) wx = 6; else if (wx > g.w - 6) wx = g.w - 6;
          if (Math.abs(wx - ant.x) < 4) ant.dir = -ant.dir;   // 被边界/牵绳卡住就掉头
          ant.wp = { x: wx };
        }
        steer(ant, ant.wp.x > ant.x ? 0 : Math.PI, 0.30);
        wander(ant, C.WANDER);
      }
      tryMove(g, ant, C.SPEED);
      gravity(g, ant);
      return;
    }

    // ---- 搬运回巢：顺着"到最近粮仓的距离"下坡，沿途留下食物素形成路线 ----
    case ST.RETURN: {
      var rx = ant.x | 0, ry = ant.y | 0;
      var ds = sim.fStore.at(rx, ry);
      if (ds >= 0 && ds <= 2){                       // 到粮仓了，卸货成"生种子"
        col.raw += 2; col.hauled++;      // 一趟搬回来的是一粒种子，不止一口的量
        // 仓满的时候就别再喊人了：喊来的每一趟都会被当场倒掉
        if (col.food + col.raw < sim.storeCap * 0.92){
          col.recruit = Math.min(col.recruit + 1.5, 14);   // 带回消息：外面有货
        } else {
          col.recruit *= 0.5;
        }
        ant.carry = 0;
        // 卸完货先去"报信"：挨个碰巢里待命的同伴，被碰到的才出动。
        // 动员是这样一只只传开的，不是食物一落地全巢就冲出去。
        ant.state = ST.REPORT;
        ant.timer = 0;
        ant.reportLeft = 3 + ((Math.random() * 3) | 0);
        ant.a += Math.PI;
        return;
      }
      var toStore = sim.fStore.pickGround(ant, true);
      if (toStore.found) steer(ant, toStore.a, 0.40);
      else {
        var hm = sim.fNest.pickGround(ant, true);
        if (hm.found) steer(ant, hm.a, 0.35);
        else steer(ant, Math.atan2(sim.nest.y - ant.y, sim.nest.x - ant.x), 0.18);
      }
      ant.a += (Math.random() - 0.5) * 0.20;

      // 靠巢太近就别涂了，否则巢内会形成假的"食物峰"把同伴困住
      var ndx = ant.x - sim.nest.x, ndy = ant.y - sim.nest.y;
      if (ndx * ndx + ndy * ndy > A.PH.NO_DEP_NEAR_NEST * A.PH.NO_DEP_NEAR_NEST && g.passable(rx, ry)){
        var pi = g.idx(rx, ry);
        var nv = ph.food[pi] + A.PH.CARRY_DEP;
        ph.food[pi] = nv > A.PH.CARRY_CAP ? A.PH.CARRY_CAP : nv;
      }
      tryMove(g, ant, C.SPEED);
      gravity(g, ant);
      return;
    }

    // ---- 挖掘 ----
    // 按文献里大头蚁巢的样子挖：竖井往下延，井壁上左右交替开扁扁的侧室，
    // 巢室上大下小、上密下疏，整个巢待在洞口的垂直投影附近。
    // （以前是"随机朝下方某个方向挖 26~72 格、尽头挖个圆房间"，巢会摊成一大片。）
    case ST.DIG: {
      if (ant.digPhase === 0){
        // 注意：这里**不能**再拦"人在蚁后室禁区里"。那是旧的"就地乱挖"留下的兜底，
        // 而起始竖井的底端就紧挨着蚁后室——拦一下，蚂蚁就永远走不到工地
        // （实测认领 0 次、全巢 6 万帧只挖了 164 格）。护住蚁后室是 phase 1 开挖时的事。
        var dd = sim.hasDig ? sim.fDig.at(ant.x | 0, ant.y | 0) : -1;
        if (dd >= 0 && dd <= 1){                        // 到工地了，认领一件活
          var task = sim.claimDigTask(ant);
          if (!task){ ant.digCool = 900; A.toIdle(ant); return; }
          ant.digPhase = 1; ant.timer = 0; ant.stall = 0;
          ant.digKind = task.kind; ant.digSi = task.si;
          ant.tx = task.x; ant.ty = task.y; ant.digR = task.r;
          return;
        }
        if (dd < 0 || ++ant.timer > 900){
          ant.digCool = 1200; A.toIdle(ant); return;
        }
        var nav = sim.fDig.pick(ant, true);
        if (nav.found) steer(ant, nav.a, 0.34);
        wander(ant, 0.26);
        tryMove(g, ant, C.SPEED);
        gravity(g, ant);
        return;
      }

      if (col.food < 1 || ant.digKind === undefined){    // 断粮，或读档后丢了任务
        ant.digPhase = 0; ant.digCool = 600; A.toIdle(ant); return;
      }

      var gx = ant.tx - ant.x, gy = ant.ty - ant.y;
      if (gx * gx + gy * gy < 1.6){                      // 挖到头了
        sim.finishDigTask(ant);
        ant.digPhase = 0; ant.digKind = undefined;
        A.toIdle(ant);
        return;
      }
      steer(ant, Math.atan2(gy, gx), 0.34);
      ant.a += (Math.random() - 0.5) * 0.08;             // 一点点手抖，边缘才不像尺子画的

      var hx = ant.x + Math.cos(ant.a) * 1.5, hy = ant.y + Math.sin(ant.a) * 1.5;
      var carved = false;
      // 蚁后室要保持盲端。但禁区不能写成"圈内一律不许挖"——起始竖井的底端就紧挨着
      // 蚁后室，一律不许挖的话蚂蚁在井底朝哪个方向都开不了工，只能磨到超时
      // （实测认领 227 次只完成 1 次）。规则是：**可以往外挖，不许往她那边挖**。
      var qr0 = sim.rooms[0], qlim = qr0.r + 5;
      var qhx = hx - qr0.x, qhy = hy - qr0.y;
      var qax = ant.x - qr0.x, qay = ant.y - qr0.y;
      var dHead = qhx * qhx + qhy * qhy;
      if (dHead < qlim * qlim && dHead <= qax * qax + qay * qay){
        steer(ant, Math.atan2(qay, qax), 0.55);
      } else if (g.get(hx | 0, hy | 0) === T.STONE){
        ant.a += (Math.random() < 0.5 ? 1 : -1) * 0.5;   // 撞石头，绕
      } else if (hy < g.surface[Math.max(0, Math.min(g.w - 1, hx | 0))] + 3){
        steer(ant, Math.PI / 2, 0.5);                    // 别挖穿地表
      } else {
        A.disc(g, hx, hy, ant.digR, T.TUNNEL, true);
        carved = true;
        if (sim.fx && sim.fx.length < 40 && Math.random() < 0.18) sim.fx.push({ x: hx, y: hy });
      }

      var ox = ant.x, oy = ant.y;
      tryMove(g, ant, C.DIG_SPEED * (ant.caste === A.CASTE.MAJOR ? C.MAJOR_DIG : 1));
      var adv = Math.sqrt((ant.x - ox) * (ant.x - ox) + (ant.y - oy) * (ant.y - oy));
      ant.hunger += C.DIG_COST * adv * 40;   // 挖洞费体力，饿得快一点；不再直接扣仓里的粮

      // 挖不动就撒手。判据看"这一帧到底有没有挖下去"，不能只看有没有挪窝：
      // 贴着石头或蚁后室禁区时，蚂蚁会一边被推着绕圈一边一格也挖不动。
      ant.timer++;
      ant.stall = (carved && adv >= 0.02) ? 0 : (ant.stall + 1);
      if (ant.stall > 200 || ant.timer > 3000){
        var sh = sim.shafts[ant.digSi];
        if (sh){
          sh.busy = 0;
          if (ant.digKind === 0 && ant.y > sh.by){ sh.bx = ant.x; sh.by = ant.y; }  // 挖到哪算哪
        }
        ant.stall = 0; ant.digPhase = 0; ant.digKind = undefined; ant.digCool = 1200;
        A.toIdle(ant);
        sim.terrainDirty = true;
        return;
      }
      if ((sim.tick & 31) === 0) sim.terrainDirty = true;
      gravity(g, ant);
      return;
    }

    // ---- 吃饭：走到粮仓，就地吃掉一份 ----
    case ST.EAT: {
      ant.timer++;
      if (sim.fStore.at(ant.x | 0, ant.y | 0) <= 1 && sim.fStore.at(ant.x | 0, ant.y | 0) >= 0){
        if (col.food >= 1){ col.food -= 1; ant.hunger = 0; }
        else ant.hunger = sim.UPKEEP * 0.5;          // 仓里没了，饿着回去，等下再来
        A.toIdle(ant);
        return;
      }
      if (ant.timer > 1800){ ant.hunger = sim.UPKEEP * 0.5; A.toIdle(ant); return; }
      var toE = sim.fStore.pick(ant, true);
      if (toE.found) steer(ant, toE.a, 0.34);
      else { A.toIdle(ant); return; }
      wander(ant, 0.26);
      tryMove(g, ant, C.SPEED);
      gravity(g, ant);
      return;
    }

    // ---- 报信：搬运蚁卸完货之后，在巢里挨个碰待命的同伴，把"外面有货"传出去。
    // 真实蚂蚁靠触角互碰和交哺来招募，动员是一只只传开的，不是全巢同时收到广播。
    case ST.REPORT: {
      ant.timer++;
      if (ant.reportLeft <= 0 || ant.timer > 900){
        if (col.recruit > 1) A.toSearch(ant);            // 自己也接着去搬
        else A.toIdle(ant);
        return;
      }
      // 一趟循环干两件事：碰到身边的待命蚁就叫醒，同时记下最近的那只在哪
      var mates = sim.ants, near = null, nearD = 1e9;
      for (var mi = 0; mi < mates.length; mi++){
        var mate = mates[mi];
        if (mate === ant || mate.state !== ST.REST) continue;
        var mdx = mate.x - ant.x, mdy = mate.y - ant.y;
        var md2 = mdx * mdx + mdy * mdy;
        if (md2 <= 2.2){
          A.toSearch(mate);
          ant.reportLeft--;
          if (sim.dbg) sim.dbg.report++;
          near = null;                                    // 这只已经叫醒了，换个方向找下一只
          break;                                          // 一帧只通报一只
        }
        // 只认走得过去的：隔着墙的同伴追不到，硬追就是贴着墙磨到超时
        if (md2 < nearD && clearLine(g, ant.x, ant.y, mate.x, mate.y)){
          nearD = md2; near = mate;
        }
      }
      // 朝最近的那只待命蚁走。以前是朝憩息室走——自从待命蚁改成"就地停下"，
      // 憩息室里并不一定有人，报信蚁于是空跑 900 帧一个也没通知到（实测 64% 的回合白跑）。
      // 楔住的时候不能再直线追人：那只同伴多半在一堵墙后面，硬追就是贴着墙磨，
      // 一路磨一路被转向，看上去就是在墙角打转。改走距离场，绕过去。
      if (near && nearD < 900 && ant.stuck < 15){
        ant.noMate = 0;
        steer(ant, Math.atan2(near.y - ant.y, near.x - ant.x), 0.34);
      } else {
        // 全巢都被叫起来了，没人可通知——这时候接着转 900 帧纯属浪费，
        // 直接收工（外面还有货就自己再去搬一趟）。
        if (++ant.noMate > 90){
          ant.noMate = 0;
          if (col.recruit > 1) A.toSearch(ant); else A.toIdle(ant);
          return;
        }
        var toR2 = sim.fNest.pick(ant, true);             // 一时没看见：往巢芯走，那儿人最多
        if (toR2.found) steer(ant, toR2.a, 0.30);
      }
      wander(ant, 0.35);
      tryMove(g, ant, C.SPEED * 0.95);
      gravity(g, ant);
      return;
    }

    // ---- 侍从：围在蚁后身边打转、给她交哺喂食。
    // 真实蚁后身边始终有一圈这样的工蚁（retinue），会梳理她、喂她、接走她产下的卵。----
    case ST.ATTEND: {
      var qn = sim.queen;
      if (!qn || qn.state !== ST.QUEEN){ A.toIdle(ant); return; }
      ant.timer++;
      if (ant.timer > C.ATTEND_SHIFT){ A.toIdle(ant); return; }   // 换班

      // 嘴里空了、蚁后又还没吃饱，就先跑一趟粮仓。真实的侍从也是往返于粮堆和蚁后之间的。
      if (ant.load <= 0 && qn.reserve < C.QUEEN_RESERVE && col.food > 5){
        if (!sim.takeFood(ant, 2)){
          var toQS = sim.fStore.pick(ant, true);
          if (toQS.found) steer(ant, toQS.a, 0.34);
          wander(ant, 0.26);
          tryMove(g, ant, C.SPEED * 0.9);
          gravity(g, ant);
        }
        return;
      }

      var adx = qn.x - ant.x, ady = qn.y - ant.y, ad2 = adx * adx + ady * ady;
      var rr2 = C.RETINUE_R * C.RETINUE_R;

      if (ad2 > rr2 * 9){                       // 还在别处：顺着到蚁后室的距离场走
        var toQ = sim.fNest.pick(ant, true);
        if (toQ.found) steer(ant, toQ.a, 0.32);
        ant.a += (Math.random() - 0.5) * 0.25;
        tryMove(g, ant, C.SPEED);
      } else if (ad2 > rr2){                    // 快到了：直接靠过去
        steer(ant, Math.atan2(ady, adx), 0.30);
        ant.a += (Math.random() - 0.5) * 0.2;
        tryMove(g, ant, C.SPEED * 0.8);
      } else {                                  // 在护卫圈里：各占一个方位站定，不是叠在一起
        var px2 = qn.x + Math.cos(ant.slot) * C.RETINUE_R * 0.8;
        var py2 = qn.y + Math.sin(ant.slot) * C.RETINUE_R * 0.8;
        if (!g.passable(px2 | 0, py2 | 0)){        // 方位点在土里就换一个，别对着墙挣扎
          ant.slot = Math.random() * 6.283;
          idleStep(g, ant, 0.02, C.SPEED * 0.3);
          return;
        }
        // 换方位要放在楔住判断**外面**：楔住之后就地站定是对的，但如果连方位都不再换，
        // 侍从会永远停在护卫圈外面，既进不去也不交哺（实测 84 个班次里有 6 个这样）。
        if (ant.timer % 300 === 0 || ant.stuck > 20){
          ant.slot = Math.random() * 6.283; ant.stuck = 0;
        }
        var pdx = px2 - ant.x, pdy = py2 - ant.y;
        if (pdx * pdx + pdy * pdy > 0.9 && ant.stuck < 10){
          steer(ant, Math.atan2(pdy, pdx), 0.26);
          tryMove(g, ant, C.SPEED * 0.4);
          gravity(g, ant);
        } else {
          idleStep(g, ant, 0.02, C.SPEED * 0.3);
        }
        // 交哺：把巢里的存粮喂给蚁后。侍从是"轮到了就等着喂"，不是"轮到那一帧
        // 正好有粮才喂"。原来写的是 timer % TROPH_TICKS === 0 && col.food > 5，
        // 两个毛病叠在一起，让产卵量直接挂在觅食的节奏上：
        //   · 阈值 5 把蚁后排在最后，存粮一紧张她先断粮；
        //   · 240 帧才碰一次运气，而招募变强之后存粮是一阵一阵的（大部队回来一波、
        //     立刻被育幼花光），侍从那一下十有八九落在低谷里。
        // 实测：存粮均值几乎没变（7.3 vs 9.6），但"存粮>5的时间占比"从 70% 掉到 42%，
        // 交哺次数跟着从 522 掉到 471，蚁口就是这么少掉一大截的。
        // 现在改成到点就欠着，等有粮再喂，上限还是每 240 帧 1 口，没有变快。
        // 交哺喂的是**自己叼回来的那一份**。侍从嘴里空了就去粮仓跑一趟
        // （见下面 ST.ATTEND 开头的取粮分支），不能站在蚁后身边把仓里的粮凭空变没。
        if (ant.troph > 0) ant.troph--;
        if (ant.troph <= 0 && ant.load > 0 && qn.reserve < C.QUEEN_RESERVE){
          ant.load--; qn.reserve += 1;
          ant.troph = C.TROPH_TICKS;
          if (sim.dbg) sim.dbg.troph++;
        }
        return;
      }
      gravity(g, ant);
      return;
    }

    // ---- 碾种子：大头蚁的兵蚁靠那对大颚在巢里把种子碾碎，
    // 搬回来的生种子必须经这一步才变成可用存粮。小工蚁也能碾，但慢得多。----
    case ST.PROCESS: {
      if (col.raw < 1 || ant.timer > 1800){ A.toIdle(ant); return; }
      ant.timer++;
      var dp = sim.fStore.at(ant.x | 0, ant.y | 0);
      if (dp >= 0 && dp <= 3){
        ant.grind++;
        var need = (ant.caste === A.CASTE.MAJOR) ? C.GRIND_MAJOR : C.GRIND_MINOR;
        if (ant.grind >= need){
          ant.grind = 0;
          col.raw -= 1; col.food += 1;
          if (sim.dbg) sim.dbg.grind++;
        }
        ant.a += (Math.random() - 0.5) * 0.6;
        tryMove(g, ant, C.SPEED * 0.32);          // 原地小幅挪动，像在啃
        gravity(g, ant);
        return;
      }
      var toP = sim.fStore.pick(ant, true);
      if (toP.found) steer(ant, toP.a, 0.34);
      ant.a += (Math.random() - 0.5) * 0.25;
      tryMove(g, ant, C.SPEED);
      gravity(g, ant);
      return;
    }

    // ---- 站岗：兵蚁在洞口附近游弋（现在只是姿态，等加了外敌就是防线）----
    case ST.GUARD: {
      ant.timer++;
      var gcx = ant.x | 0, gcy = ant.y | 0;
      var de = sim.fExit.at(gcx, gcy);
      if (g.get(gcx, gcy) === T.SKY){
        // 大头蚁的兵蚁主要待在巢里，不在地表游荡——上到地面就往洞里退
        var inw = sim.fNest.pick(ant, true);
        if (inw.found) steer(ant, inw.a, 0.34);
        ant.a += (Math.random() - 0.5) * 0.2;
      } else if (de < 0 || de > C.GUARD_RADIUS){
        var toE = sim.fExit.pick(ant, true);
        if (toE.found) steer(ant, toE.a, 0.30);
        ant.a += (Math.random() - 0.5) * 0.25;
      } else {
        idleStep(g, ant, 0.025, C.SPEED * 0.5);        // 守在洞口内侧，基本不动
        return;
      }
      tryMove(g, ant, C.SPEED * 0.62);
      gravity(g, ant);
      return;
    }

    // ---- 巢内待命：就地停下歇着 ----
    // 蚂蚁不会为了"歇一会儿"横穿整个巢跑去指定的憩息室。以前那样做的结果是：
    // 一旦路上某段走不通，蚂蚁就在半路原地打转，看着像坏了。
    // 现在是：还在外面就先回巢；进了巢就在附近找个贴壁的地方停下。
    // 憩息室仍然有意义——它就在巢的中段，绝大多数干完活的蚂蚁本来就停在那一带。
    case ST.REST: {
      ant.timer++;
      var rx2 = ant.x | 0, ry2 = ant.y | 0;
      var ci2 = rx2 < 0 ? 0 : (rx2 >= g.w ? g.w - 1 : rx2);

      if (ry2 <= g.surface[ci2]){                  // 还在地面上：先回巢
        var home2 = sim.fNest.pick(ant, true);
        if (home2.found) steer(ant, home2.a, 0.30);
        else ant.a += (Math.random() - 0.5) * 0.9;
        wander(ant, 0.25);
        tryMove(g, ant, C.SPEED * 0.8);
        gravity(g, ant);
        return;
      }

      // 憩息室就在旁边（12 格以内）才走过去，远了就别折腾
      var room = sim.hasRest ? sim.restRoomAt(ant.x, ant.y) : null;
      if (!room && sim.hasRest && !ant.spot && ant.timer < 600){
        var dR = sim.fRest.at(rx2, ry2);
        if (dR > 0 && dR <= 12){
          var toR = sim.fRest.pick(ant, true);
          if (toR.found){
            steer(ant, toR.a, 0.30);
            ant.a += (Math.random() - 0.5) * 0.25;
            tryMove(g, ant, C.SPEED * 0.7);
            gravity(g, ant);
            return;
          }
        }
      }

      // 挑一个落脚点。贴着侧壁或天花板的优先——大头蚁本来就爱挂在巢室壁上，
      // 而且这样也不会全堆在地板中央。
      if (!ant.spot){
        var cells = (room && room.cells && room.cells.length) ? room.cells : null;
        var bx3 = rx2, by3 = ry2;
        for (var pk = 0; pk < 12; pk++){
          var ox3, oy3;
          if (cells){
            var cand = cells[(Math.random() * cells.length) | 0];
            ox3 = cand % g.w; oy3 = (cand / g.w) | 0;
          } else {
            ox3 = rx2 + ((Math.random() * 7) | 0) - 3;
            oy3 = ry2 + ((Math.random() * 7) | 0) - 3;
          }
          if (!g.passable(ox3, oy3)) continue;
          var oc3 = ox3 < 0 ? 0 : (ox3 >= g.w ? g.w - 1 : ox3);
          if (oy3 <= g.surface[oc3]) continue;               // 歇在巢里，不跑到地面上
          bx3 = ox3; by3 = oy3;
          if (!g.passable(ox3, oy3 - 1) || !g.passable(ox3 - 1, oy3) ||
              !g.passable(ox3 + 1, oy3)) break;              // 挨着壁/天花板，就它了
        }
        ant.spot = { x: bx3 + 0.5, y: by3 + 0.5 };
      }

      var sdx = ant.spot.x - ant.x, sdy = ant.spot.y - ant.y;
      if (sdx * sdx + sdy * sdy > 1.4){
        // 走不过去就别较劲了，就地趴下。反复重挑落脚点会让待命蚁一直在巢里游荡。
        // 楔住也一样：待命蚁本来就没有非去不可的地方，卡住就当场歇下，
        // 别在墙角一直蹭（那是"待命蚁在打转"的唯一来源）。
        if (ant.stuck > 12 || ant.timer % 240 === 0) ant.spot = { x: ant.x, y: ant.y };
        steer(ant, Math.atan2(sdy, sdx), 0.28);
        ant.a += (Math.random() - 0.5) * 0.2;
        tryMove(g, ant, C.SPEED * 0.6);
        gravity(g, ant);
      } else {
        idleStep(g, ant, 0.012, C.SPEED * 0.35);      // 站定
      }
      return;
    }

    // ---- 育幼：全程顺着"到最饿幼虫"的距离场走，走到跟前就喂 ----
    // 不做"看见了就直线冲"——中间隔着岩壁会一直撞墙，而且再也退不回场导航。
    case ST.NURSE: {
      if ((col.food < 1 && ant.load <= 0) || ant.timer > 2400){
        if (sim.dbg && ant.timer > 2400) sim.dbg.nurseTimeout++;
        if (ant.load > 0){ col.food += ant.load; ant.load = 0; }   // 没送出去的还回仓
        A.toIdle(ant); return;
      }
      ant.timer++;

      // 手上没粮就先去粮仓叼一口。存粮不会凭空少一份——得有蚂蚁跑这一趟。
      if (ant.load <= 0){
        if (sim.takeFood(ant, sim.MEAL_FOOD)) return;
        var toS = sim.fStore.pick(ant, true);
        if (toS.found) steer(ant, toS.a, 0.34);
        wander(ant, 0.26);
        tryMove(g, ant, C.SPEED);
        gravity(g, ant);
        return;
      }

      var list = col.brood;
      for (var bi = 0; bi < list.length; bi++){
        var lb = list[bi];
        if (lb.stage !== 1 || lb.fed >= sim.mealsFor(lb)) continue;
        var ldx = lb.x - ant.x, ldy = lb.y - ant.y;
        if (ldx * ldx + ldy * ldy < 3.2){
          ant.load -= sim.MEAL_FOOD; if (ant.load < 0) ant.load = 0;
          lb.fed++; lb.hunger = 0;
          if (sim.dbg) sim.dbg.feed++;
          A.toIdle(ant);
          return;
        }
      }

      var fld = sim.hasBrood ? sim.fBrood : sim.fNest;
      var to = fld.pick(ant, true);
      if (to.found) steer(ant, to.a, 0.34);
      ant.a += (Math.random() - 0.5) * 0.26;
      tryMove(g, ant, C.SPEED);
      gravity(g, ant);
      return;
    }

  }
};

})();
