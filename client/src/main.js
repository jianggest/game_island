// 入口：连接网络、管理界面切换、把棋盘点击映射为游戏动作
import { Net } from './net/socket.js';
import { BoardView } from './three/board.js';
import * as ui from './ui/ui.js';

const $ = (id) => document.getElementById(id);

const net = new Net();
let board = null;
let state = null;        // 最新游戏状态（本人视角）
let myIdx = -1;
let boardKey = null;     // 用于检测是否需要重建静态棋盘
let buildMode = null;    // 'road' | 'settlement' | 'city'，主阶段手动选择的建造类型

// ---- 动作发送（统一错误提示）----
async function act(action) {
  const res = await net.action(action);
  if (!res?.ok) ui.toast(res?.error || '操作失败');
  return res;
}

// ---- 大厅 ----
$('btn-create').addEventListener('click', async () => {
  const name = $('input-name').value.trim();
  if (!name) return showLobbyError('请输入昵称');
  const res = await net.emit('createRoom', {
    name,
    mapMode: $('select-map').value,
    maxPlayers: $('select-players').value,
    turnSeconds: $('select-timer').value,
  });
  if (!res.ok) return showLobbyError(res.error);
  enterRoom(res);
});

$('btn-join').addEventListener('click', async () => {
  const name = $('input-name').value.trim();
  const code = $('input-code').value.trim().toUpperCase();
  if (!name) return showLobbyError('请输入昵称');
  if (code.length !== 4) return showLobbyError('请输入 4 位房间码');
  const res = await net.emit('joinRoom', { code, name });
  if (!res.ok) return showLobbyError(res.error);
  enterRoom(res);
});

function showLobbyError(msg) { $('lobby-error').textContent = msg; }

function enterRoom(res) {
  myIdx = res.idx;
  net.saveSession(res.code, res.playerKey ?? net.session()?.playerKey);
  ui.switchScreen('room');
}

$('btn-start').addEventListener('click', async () => {
  const res = await net.emit('startGame');
  if (!res.ok) $('room-error').textContent = res.error;
});

$('btn-leave').addEventListener('click', () => {
  net.clearSession();
  location.reload();
});

// ---- 网络事件 ----
net.on('resumed', (res) => {
  if (res?.ok) {
    myIdx = res.idx;
    if (!res.started) ui.switchScreen('room');
  }
});

net.on('room', (snap) => {
  if (!snap.started) {
    ui.switchScreen('room');
    ui.renderRoom(snap, snap.players[myIdx]?.isHost);
  }
});

net.on('state', (snap) => {
  state = snap;
  myIdx = snap.you;
  ui.switchScreen('game');
  if (!board) {
    board = new BoardView($('canvas-container'), {
      onPickVertex: handlePickVertex,
      onPickEdge: handlePickEdge,
      onPickTile: handlePickTile,
    });
  }
  const key = snap.board.tiles.map((t) => t.terrain).join('');
  if (key !== boardKey) {
    boardKey = key;
    board.setBoard(snap.board);
  }
  board.update(snap);
  syncPlacementMode();
  ui.renderHud(snap, hudCallbacks);
});

// ---- 放置模式同步 ----
function syncPlacementMode() {
  const myColor = state.players[myIdx].color;
  const myTurn = myIdx === state.current && state.phase !== 'ended';
  const legal = state.legal || {};
  $('btn-cancel-mode').classList.add('hidden');

  if (!myTurn) { board.setMode(null); buildMode = null; return; }

  switch (state.expect) {
    case 'setupSettlement':
      board.setMode('vertex', legal.settlements, 'settlement', myColor);
      return;
    case 'setupRoad':
    case 'freeRoad':
      board.setMode('edge', legal.roads, 'road', myColor);
      return;
    case 'robber':
      board.setMode('tile', legal.robber, 'robber', myColor);
      return;
    case 'main':
      if (buildMode === 'road') {
        board.setMode('edge', legal.roads, 'road', myColor);
      } else if (buildMode === 'settlement') {
        board.setMode('vertex', legal.settlements, 'settlement', myColor);
      } else if (buildMode === 'city') {
        board.setMode('vertex', legal.cities, 'city', myColor);
      } else {
        board.setMode(null);
        return;
      }
      $('btn-cancel-mode').classList.remove('hidden');
      return;
    default:
      board.setMode(null);
  }
}

function setBuildMode(mode) {
  buildMode = buildMode === mode ? null : mode;
  syncPlacementMode();
  if (buildMode) ui.toast(`${ui.buildHint(buildMode)}，点击地图上的高亮位置`, 'info');
}

function handlePickVertex(vid) {
  if (state.expect === 'setupSettlement') act({ type: 'placeSetupSettlement', vertex: vid });
  else if (buildMode === 'settlement') { buildMode = null; act({ type: 'buildSettlement', vertex: vid }); }
  else if (buildMode === 'city') { buildMode = null; act({ type: 'buildCity', vertex: vid }); }
}

function handlePickEdge(eid) {
  if (state.expect === 'setupRoad') act({ type: 'placeSetupRoad', edge: eid });
  else if (state.expect === 'freeRoad') act({ type: 'buildRoad', edge: eid });
  else if (buildMode === 'road') { buildMode = null; act({ type: 'buildRoad', edge: eid }); }
}

function handlePickTile(tileId) {
  if (state.expect === 'robber') act({ type: 'moveRobber', tile: tileId });
}

// ---- HUD 按钮 ----
function exitToLobby() { net.clearSession(); location.reload(); }
$('btn-exit').addEventListener('click', () => ui.showExitConfirm(exitToLobby));
$('btn-roll').addEventListener('click', () => act({ type: 'roll' }));
$('btn-end-turn').addEventListener('click', () => { buildMode = null; act({ type: 'endTurn' }); });
$('btn-build-road').addEventListener('click', () => setBuildMode('road'));
$('btn-build-settlement').addEventListener('click', () => setBuildMode('settlement'));
$('btn-build-city').addEventListener('click', () => setBuildMode('city'));
$('btn-cancel-mode').addEventListener('click', () => { buildMode = null; syncPlacementMode(); });
$('btn-buy-dev').addEventListener('click', () => act({ type: 'buyDevCard' }));
$('btn-skip-roads').addEventListener('click', () => act({ type: 'skipFreeRoads' }));
$('btn-dev-cards').addEventListener('click', () => {
  if (state) ui.showDevCardsDialog(state, (card, args) => act({ type: 'playDevCard', card, ...args }));
});
$('btn-trade').addEventListener('click', () => {
  if (state) ui.showTradeDialog(state, {
    onBankTrade: (give, take) => act({ type: 'bankTrade', give, take }),
    onOffer: (give, get) => act({ type: 'offerTrade', give, get }),
  });
});

const hudCallbacks = {
  onDiscard: (resources) => act({ type: 'discard', resources }),
  onSteal: (target) => act({ type: 'steal', target }),
  onRespondTrade: (accept) => act({ type: 'respondTrade', accept }),
  onFinalizeTrade: (withIdx) => act({ type: 'finalizeTrade', with: withIdx }),
  onCancelTrade: () => act({ type: 'cancelTrade' }),
  onExit: exitToLobby,
};

// ---- 聊天 ----
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('chat-input');
  if (input.value.trim()) net.chat(input.value);
  input.value = '';
});

// 建造/购买花费提示
ui.initCostTooltips();

// 调试钩子：自动化测试用（定位画布拾取目标的屏幕坐标）
window.__debug = { board: () => board, state: () => state };

// ---- 回合倒计时 ----
setInterval(() => {
  ui.renderTimer(state?.phase === 'main' || state?.phase === 'setup' ? state?.timerEndsAt : null);
}, 500);
