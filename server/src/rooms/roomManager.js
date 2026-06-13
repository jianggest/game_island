// 房间与会话管理：房间码、入座、断线重连、回合计时器
import { randomBytes } from 'node:crypto';
import { createGame, applyAction, autoCompleteTurn, stateForViewer, legalSpotsFor } from '../game/engine.js';

const rooms = new Map(); // code -> room

function genCode() {
  // 4 位易读房间码（去掉易混淆字符）
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

export function createRoom({ name, mapMode, maxPlayers, turnSeconds }) {
  const code = genCode();
  const playerKey = randomBytes(12).toString('hex');
  const room = {
    code,
    settings: {
      mapMode: mapMode === 'land' ? 'land' : 'island',
      maxPlayers: Math.min(4, Math.max(2, Number(maxPlayers) || 4)),
      turnSeconds: [0, 60, 90, 120].includes(Number(turnSeconds)) ? Number(turnSeconds) : 0,
    },
    players: [{ key: playerKey, name, socketId: null, connected: false }],
    hostKey: playerKey,
    game: null,
    timer: null,
    timerEndsAt: null,
    createdAt: Date.now(),
  };
  rooms.set(code, room);
  return { room, playerKey };
}

export function joinRoom(code, name) {
  const room = rooms.get(code?.toUpperCase());
  if (!room) return { error: '房间不存在' };
  if (room.game) return { error: '游戏已开始，无法加入' };
  if (room.players.length >= room.settings.maxPlayers) return { error: '房间已满' };
  const playerKey = randomBytes(12).toString('hex');
  room.players.push({ key: playerKey, name, socketId: null, connected: false });
  return { room, playerKey };
}

export function findRoom(code) {
  return rooms.get(code?.toUpperCase()) || null;
}

export function resumeSeat(code, playerKey) {
  const room = findRoom(code);
  if (!room) return { error: '房间不存在' };
  const idx = room.players.findIndex((p) => p.key === playerKey);
  if (idx === -1) return { error: '座位不存在' };
  return { room, idx };
}

export function startGame(room) {
  if (room.game) return { error: '游戏已开始' };
  if (room.players.length < 2) return { error: '至少需要 2 名玩家' };
  room.game = createGame({
    mapMode: room.settings.mapMode,
    playerNames: room.players.map((p) => p.name),
  });
  syncConnected(room);
  return {};
}

export function syncConnected(room) {
  if (!room.game) return;
  room.game.players.forEach((gp, i) => {
    gp.connected = !!room.players[i]?.connected;
  });
}

export function act(room, playerIdx, action) {
  if (!room.game) return { ok: false, error: '游戏尚未开始' };
  return applyAction(room.game, playerIdx, action);
}

// 回合计时器：仅在正式回合（掷骰/主阶段等）启用，超时自动托管完成该回合
export function armTurnTimer(room, onExpire) {
  clearTurnTimer(room);
  const secs = room.settings.turnSeconds;
  const g = room.game;
  if (!secs || !g || g.phase === 'ended') return;
  room.timerEndsAt = Date.now() + secs * 1000;
  room.timer = setTimeout(() => {
    if (!room.game || room.game.phase === 'ended') return;
    room.game.log.push(`⏱ ${room.game.players[room.game.current].name} 超时，系统自动完成本回合。`);
    autoCompleteTurn(room.game);
    onExpire(room);
  }, secs * 1000);
}

export function clearTurnTimer(room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
  room.timerEndsAt = null;
}

export function lobbySnapshot(room) {
  return {
    code: room.code,
    settings: room.settings,
    started: !!room.game,
    players: room.players.map((p, i) => ({
      name: p.name, connected: p.connected, isHost: p.key === room.hostKey, idx: i,
    })),
  };
}

export function gameSnapshotFor(room, playerIdx) {
  if (!room.game) return null;
  syncConnected(room);
  const snap = stateForViewer(room.game, playerIdx);
  snap.timerEndsAt = room.timerEndsAt;
  snap.legal = legalSpotsFor(room.game, playerIdx);
  return snap;
}

export function removeRoomIfEmpty(room) {
  const anyConnected = room.players.some((p) => p.connected);
  if (!anyConnected) {
    // 全员离线 10 分钟后回收房间
    setTimeout(() => {
      const r = rooms.get(room.code);
      if (r && !r.players.some((p) => p.connected)) {
        clearTurnTimer(r);
        rooms.delete(room.code);
      }
    }, 10 * 60 * 1000);
  }
}
