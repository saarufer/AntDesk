/* Electron 主进程：把网页版包成一个桌面窗口
   桌宠的几个要点都在这儿：
   - backgroundThrottling:false —— 切到后台也别停
   - 关窗口 = 收进托盘，蚁群继续活；真要退出走托盘菜单
   - 记住窗口位置/大小/是否置顶 */
'use strict';
const { app, BrowserWindow, Tray, Menu, shell, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const ICON = path.join(ROOT, 'assets', 'icon.ico');
const IS_MAC = process.platform === 'darwin';

let win = null;
let tray = null;
let quitting = false;
let statePath = null;

function readState(){
  try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch (e){ return {}; }
}
function writeState(){
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getNormalBounds();
    fs.writeFileSync(statePath, JSON.stringify({
      x: b.x, y: b.y, width: b.width, height: b.height,
      onTop: win.isAlwaysOnTop()
    }));
  } catch (e){ /* 记不住位置不是什么大事 */ }
}

function createWindow(){
  const s = readState();
  win = new BrowserWindow({
    width: s.width || 1180,
    height: s.height || 880,
    x: s.x, y: s.y,
    minWidth: 760, minHeight: 560,
    title: '蚁巢 · Pheidole',
    icon: ICON,
    backgroundColor: '#14110e',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      backgroundThrottling: false,   // 最小化/遮挡时也继续跑——桌宠的意义就在这
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  if (s.onTop) win.setAlwaysOnTop(true);
  win.loadFile(path.join(ROOT, 'index.html'));
  win.once('ready-to-show', () => win.show());

  win.on('close', (e) => {
    writeState();
    if (!quitting){          // 关窗口只是收起来，蚁群还在过日子
      e.preventDefault();
      win.hide();
    }
  });
  win.on('resize', writeState);
  win.on('move', writeState);

  // 页面里的外链走系统浏览器，别在应用窗口里打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function buildTray(){
  // macOS 的 Tray 读不了 .ico，而且菜单栏图标得缩到 18px，不然会撑满整条菜单栏
  tray = new Tray(IS_MAC
    ? nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png')).resize({ width: 18, height: 18 })
    : ICON);
  const menu = Menu.buildFromTemplate([
    { label: '显示蚁巢', click: () => { win.show(); win.focus(); } },
    {
      label: '窗口置顶', type: 'checkbox',
      checked: win.isAlwaysOnTop(),
      click: (item) => { win.setAlwaysOnTop(item.checked); writeState(); }
    },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } }
  ]);
  tray.setToolTip('蚁巢 · Pheidole（关窗口会收进这里，蚁群继续活动）');
  tray.setContextMenu(menu);
  tray.on('double-click', () => { win.show(); win.focus(); });
}

// 只允许开一个实例，第二次点图标就把已有窗口叫出来
if (!app.requestSingleInstanceLock()){
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win){ win.show(); win.focus(); }
  });

  app.whenReady().then(() => {
    statePath = path.join(app.getPath('userData'), 'window.json');
    createWindow();
    buildTray();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else { win.show(); win.focus(); }
    });
  });

  app.on('before-quit', () => { quitting = true; writeState(); });
  // 关掉所有窗口不退出：托盘里还在
  app.on('window-all-closed', () => { if (process.platform !== 'darwin' && quitting) app.quit(); });
}
