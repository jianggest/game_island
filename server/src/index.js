// 服务端入口：Express 静态托管 + Socket.IO 实时通信
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import * as rm from './rooms/roomManager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');

const app = express();
// 打印来自其他设备的访问，便于排查局域网联通性
app.use((req, _res, next) => {
  const ip = req.socket.remoteAddress || '';
  if (!ip.endsWith('127.0.0.1') && ip !== '::1') console.log(`[访问] ${ip} ${req.method} ${req.url}`);
  next();
});
app.use(express.static(path.join(root, 'client')));
app.use('/shared', express.static(path.join(root, 'shared')));

const httpServer = createServer(app);
const io = new Server(httpServer);

// 给房间内每个已连接玩家发送各自视角的状态
function broadcastGame(room) {
  for (const [i, seat] of room.players.entries()) {
    if (seat.socketId) {
      io.to(seat.socketId).emit('state', rm.gameSnapshotFor(room, i));
    }
  }
}

function broadcastLobby(room) {
  for (const seat of room.players) {
    if (seat.socketId) io.to(seat.socketId).emit('room', rm.lobbySnapshot(room));
  }
}

function afterAction(room) {
  if (!room.game) return;
  // 回合切换或进入新待决阶段时重置计时器
  rm.armTurnTimer(room, (r) => {
    rm.armTurnTimer(r, () => {}); // 托管后的下一回合继续计时
    broadcastGame(r);
  });
  broadcastGame(room);
}

io.on('connection', (socket) => {
  let room = null;
  let seatIdx = -1;

  const attach = (r, idx) => {
    room = r;
    seatIdx = idx;
    r.players[idx].socketId = socket.id;
    r.players[idx].connected = true;
  };

  socket.on('createRoom', ({ name, mapMode, maxPlayers, turnSeconds }, cb) => {
    name = String(name || '').trim().slice(0, 12) || '玩家';
    const { room: r, playerKey } = rm.createRoom({ name, mapMode, maxPlayers, turnSeconds });
    attach(r, 0);
    cb({ ok: true, code: r.code, playerKey, idx: 0 });
    broadcastLobby(r);
  });

  socket.on('joinRoom', ({ code, name }, cb) => {
    name = String(name || '').trim().slice(0, 12) || '玩家';
    const res = rm.joinRoom(code, name);
    if (res.error) return cb({ ok: false, error: res.error });
    const joinIdx = res.room.players.length - 1;
    attach(res.room, joinIdx);
    cb({ ok: true, code: res.room.code, playerKey: res.room.players.at(-1).key, idx: joinIdx });
    broadcastLobby(res.room);
  });

  socket.on('resume', ({ code, playerKey }, cb) => {
    const res = rm.resumeSeat(code, playerKey);
    if (res.error) return cb({ ok: false, error: res.error });
    attach(res.room, res.idx);
    cb({ ok: true, code: res.room.code, started: !!res.room.game, idx: res.idx });
    broadcastLobby(res.room);
    if (res.room.game) {
      res.room.game.log.push(`${res.room.players[res.idx].name} 重新连接。`);
      broadcastGame(res.room);
    }
  });

  socket.on('startGame', (...args) => {
    const cb = args.find((a) => typeof a === 'function') || (() => {});
    if (!room) return cb({ ok: false, error: '不在房间中' });
    if (room.players[seatIdx].key !== room.hostKey) return cb({ ok: false, error: '只有房主能开始游戏' });
    const res = rm.startGame(room);
    if (res.error) return cb({ ok: false, error: res.error });
    cb({ ok: true });
    broadcastLobby(room);
    afterAction(room);
  });

  socket.on('action', (action, cb) => {
    if (!room || !room.game) return cb?.({ ok: false, error: '游戏尚未开始' });
    const res = rm.act(room, seatIdx, action);
    cb?.(res);
    if (res.ok) afterAction(room);
  });

  socket.on('chat', (text) => {
    if (!room) return;
    text = String(text || '').trim().slice(0, 200);
    if (!text) return;
    const name = room.players[seatIdx].name;
    if (room.game) {
      room.game.log.push(`💬 ${name}：${text}`);
      broadcastGame(room);
    } else {
      for (const seat of room.players) {
        if (seat.socketId) io.to(seat.socketId).emit('lobbyChat', { name, text });
      }
    }
  });

  socket.on('disconnect', () => {
    if (!room) return;
    const seat = room.players[seatIdx];
    if (seat && seat.socketId === socket.id) {
      seat.socketId = null;
      seat.connected = false;
      if (room.game) {
        room.game.log.push(`${seat.name} 断开连接（座位保留，可重连）。`);
        broadcastGame(room);
      } else {
        broadcastLobby(room);
      }
      rm.removeRoomIfEmpty(room);
    }
  });
});

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0'; // 绑定所有网卡，局域网设备可直接访问
httpServer.listen(PORT, HOST, () => {
  console.log(`卡坦岛风格桌游服务已启动：http://localhost:${PORT}`);
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs) {
      if (a.family === 'IPv4' && !a.internal) {
        console.log(`局域网访问：http://${a.address}:${PORT}`);
      }
    }
  }
});
