/* main.js — 启动流程、循环、摄像机输入、HUD、存档 */
(function(){
'use strict';
var A = window.AntSim;

var GW = 220, GH = 150;
var cv = document.getElementById('cv');
cv.width = 1100; cv.height = 750;          // 画布后备分辨率（CSS 会缩放到容器宽度）

var sim = new A.Sim(GW, GH);
var view = new A.Render(sim, cv, 8);       // 地形离屏 8px/格

var paused = false, speed = 1, feedCd = 0, booting = true;
var pointer = { feeding: false, x: 0, y: 0 };
var drag = null;

var el = {
  ants:   document.getElementById('s-ants'),
  brood:  document.getElementById('s-brood'),
  major:  document.getElementById('s-major'),
  tend:   document.getElementById('s-tend'),
  raw:    document.getElementById('s-raw'),
  food:   document.getElementById('s-food'),
  rooms:  document.getElementById('s-rooms'),
  ground: document.getElementById('s-ground'),
  dug:    document.getElementById('s-dug'),
  day:    document.getElementById('s-day'),
  pause:  document.getElementById('b-pause'),
  speed:  document.getElementById('b-speed'),
  phero:  document.getElementById('b-phero'),
  fit:    document.getElementById('b-fit'),
  gear:   document.getElementById('b-gear'),
  panel:  document.getElementById('settings'),
  reset:  document.getElementById('b-reset'),
  wipe:   document.getElementById('b-wipe'),
  saveSt: document.getElementById('save-state'),
  splash: document.getElementById('splash'),
  spGo:   document.getElementById('sp-go'),
  spText: document.getElementById('sp-status'),
  spBar:  document.getElementById('sp-bar')
};

function hud(){
  var s = sim.stats();
  el.ants.textContent   = s.ants + '/' + sim.targetPop;
  el.brood.textContent  = s.eggs + '/' + s.larvae + '/' + s.pupae;
  el.major.textContent  = s.majors;
  el.tend.textContent   = s.tenders;
  el.raw.textContent    = s.raw;
  el.food.textContent   = s.food + '/' + s.cap;
  el.rooms.textContent  = s.granary + '/' + s.rest;
  el.ground.textContent = s.ground;
  el.dug.textContent    = s.dug;
  el.day.textContent    = s.day;
}

// ---- 坐标：鼠标 → 画布像素 → 世界格 ----
function canvasPx(e){
  var r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * cv.width,
           y: (e.clientY - r.top) / r.height * cv.height };
}
function toTile(e){
  var p = canvasPx(e);
  var w = view.toWorld(p.x, p.y);
  return { x: Math.floor(w.x), y: Math.floor(w.y) };
}

cv.addEventListener('contextmenu', function(e){ e.preventDefault(); });
cv.addEventListener('pointerdown', function(e){
  cv.setPointerCapture(e.pointerId);
  if (e.button === 0){                       // 左键投喂
    pointer.feeding = true;
    var p = toTile(e); pointer.x = p.x; pointer.y = p.y;
    sim.feed(p.x, p.y, 12);
    feedCd = 8;
  } else {                                   // 右键/中键拖动平移
    var q = canvasPx(e);
    drag = { x: q.x, y: q.y };
  }
});
cv.addEventListener('pointermove', function(e){
  var p = canvasPx(e);
  if (drag){
    view.pan(p.x - drag.x, p.y - drag.y);
    drag.x = p.x; drag.y = p.y;
    return;
  }
  var w = view.toWorld(p.x, p.y);
  pointer.x = Math.floor(w.x); pointer.y = Math.floor(w.y);
});
window.addEventListener('pointerup', function(){ pointer.feeding = false; drag = null; });
cv.addEventListener('wheel', function(e){
  e.preventDefault();
  var p = canvasPx(e);
  view.zoomAt(p.x, p.y, e.deltaY < 0 ? 1.15 : 1 / 1.15);
}, { passive: false });

function togglePause(){
  paused = !paused;
  el.pause.textContent = paused ? '继续' : '暂停';
  el.pause.classList.toggle('on', paused);
}
function togglePhero(){
  view.showPhero = !view.showPhero;
  el.phero.classList.toggle('on', view.showPhero);
}
el.pause.onclick = togglePause;
el.phero.onclick = togglePhero;
el.fit.onclick = function(){ view.fit(); };
el.speed.onclick = function(){
  speed = speed === 1 ? 2 : (speed === 2 ? 4 : 1);
  el.speed.textContent = '速度 ' + speed + 'x';
};
el.gear.onclick = function(){
  el.panel.hidden = !el.panel.hidden;
  el.gear.classList.toggle('on', !el.panel.hidden);
};

// ---- 生长速度 ----
var growthBtns = Array.prototype.slice.call(document.querySelectorAll('#settings .g'));
function syncGrowthBtns(){
  growthBtns.forEach(function(b){ b.classList.toggle('on', +b.dataset.g === sim.growth); });
}
var popBtns = Array.prototype.slice.call(document.querySelectorAll('#settings .p'));
function syncPopBtns(){
  popBtns.forEach(function(b){ b.classList.toggle('on', +b.dataset.p === sim.targetPop); });
}
popBtns.forEach(function(b){
  b.onclick = function(){ sim.targetPop = +b.dataset.p; syncPopBtns(); hud(); save('已改种群规模'); };
});

growthBtns.forEach(function(b){
  b.onclick = function(){ sim.setGrowth(+b.dataset.g); syncGrowthBtns(); save('已切换生长速度'); };
});

// ---- 存档 ----
function stamp(){
  var d = new Date();
  return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
}
function save(why){
  var ok = A.saveGame(sim);
  el.saveSt.textContent = ok ? ('已保存 ' + stamp() + (why ? '（' + why + '）' : ''))
                             : '保存失败（浏览器存储空间不足？）';
}
el.reset.onclick = function(){
  var keep = sim.growth, keepPop = sim.targetPop;
  sim.reset();
  sim.setGrowth(keep);
  sim.targetPop = keepPop;                 // 重开不该把设置也重置掉
  view.buildSky(); view.buildDecor();
  sim.grid.fullRedraw = true;
  view.fit();
  syncGrowthBtns(); syncPopBtns();
  save('已重开');
  hud();
};
el.wipe.onclick = function(){
  A.clearSave();
  el.saveSt.textContent = '存档已清空，下次打开是新的蚁群';
};
setInterval(function(){ if (!booting) save(); }, 30000);
window.addEventListener('beforeunload', function(){ if (!booting) A.saveGame(sim); });
document.addEventListener('visibilitychange', function(){
  if (document.hidden && !booting) A.saveGame(sim);
});

window.addEventListener('keydown', function(e){
  if (e.code === 'Space'){ e.preventDefault(); togglePause(); }
  else if (e.key === 'p' || e.key === 'P') togglePhero();
  else if (e.key === 'f' || e.key === 'F') view.fit();
});

// ---- 主循环 ----
// 窗口最小化、切后台、电脑睡眠时浏览器会停掉 rAF。恢复时如果发现帧间隔很大，
// 就把这段"失踪的时间"当离线时段补算一下，蚁群才不会因为你切了个窗口就冻住。
var frames = 0, lastT = 0;

// 载入完不自动跳过——封面得让人看清楚。亮出按钮，点了才进。
function armSplashGo(){
  el.spGo.hidden = false;
  el.spGo.focus();
}
function dismissSplash(){
  el.spGo.hidden = true;
  el.splash.classList.add('gone');
  setTimeout(function(){ el.splash.hidden = true; }, 520);
}
el.spGo.onclick = dismissSplash;
el.splash.addEventListener('click', function(e){        // 点封面任意处也行
  if (!el.spGo.hidden) dismissSplash();
});
window.addEventListener('keydown', function(e){
  if (!el.spGo.hidden && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); dismissSplash(); }
});

function resumeCatchUp(gapMs){
  booting = true;
  el.splash.hidden = false;
  el.splash.classList.remove('gone');
  el.spText.textContent = '你不在的时候，蚁群还在忙…';
  el.spBar.style.width = '6%';
  A.catchUp(sim, gapMs, 1500,
    function(p){ el.spBar.style.width = (6 + p * 94).toFixed(0) + '%'; },
    function(done){
      el.spText.textContent = '蚁群继续活动了 ' + Math.max(1, Math.round(done / 3600)) + ' 天';
      el.spBar.style.width = '100%';
      hud();
      booting = false;
      lastT = performance.now();
      armSplashGo();
    });
}

function loop(){
  requestAnimationFrame(loop);
  var now = performance.now();
  var gap = now - lastT;
  lastT = now;
  if (!booting && frames > 30 && gap > 5000){   // 中间断了一段：最小化/睡眠/切后台
                                                // frames>30 是护栏，别把启动那几帧的抖动当离线
    A.saveGame(sim);
    resumeCatchUp(gap);
    return;
  }
  if (!paused && !booting){
    if (pointer.feeding){
      feedCd--;
      if (feedCd <= 0){ sim.feed(pointer.x, pointer.y, 8); feedCd = 8; }
    }
    for (var i = 0; i < speed; i++) sim.step();
  }
  view.draw();
  if (++frames % 10 === 0) hud();
}

// ---- 启动：读档 → 离线追赶 → 收起封面 ----
function finishBoot(msg){
  el.spText.textContent = msg;
  el.spBar.style.width = '100%';
  view.fit();
  view.draw();                       // 首帧的全图重画藏在封面后面
  hud();
  booting = false;
  armSplashGo();
  lastT = performance.now();
  loop();
}

function boot(){
  var savedAt = A.loadGame(sim);
  syncGrowthBtns(); syncPopBtns();
  if (!savedAt){
    el.saveSt.textContent = '新蚁群';
    finishBoot('新的蚁群，开始了');
    return;
  }
  var elapsed = Math.max(0, Date.now() - savedAt);
  el.saveSt.textContent = '已读取存档';
  if (elapsed < 20000){
    finishBoot('蚁群还在原地');
    return;
  }
  el.spText.textContent = '你不在的时候，蚁群还在忙…';
  A.catchUp(sim, elapsed, 2500,
    function(p){ el.spBar.style.width = (p * 100).toFixed(0) + '%'; },
    function(done, target){
      var mins = Math.round(done / 60 / 60);
      var real = Math.round(elapsed / 60000);
      var msg;
      if (done >= target) msg = '离线的 ' + real + ' 分钟里，蚁群继续活动了';
      else msg = '追上了其中 ' + (mins < 1 ? '不到 1' : mins) + ' 分钟（离线 ' + real + ' 分钟，太久的部分跳过了）';
      finishBoot(msg);
    });
}

// 方便在控制台里查看/调参：__antsim.sim.colony.food = 500 之类
window.__antsim = { sim: sim, view: view, cfg: A.CFG, ph: A.PH, save: save };

boot();
})();
