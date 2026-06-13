// 简易陪玩机器人：加入指定房间，轮到自己时按合法位置自动行动
// 用法：node server/test/bot.js <房间码> [昵称]
import { io } from 'socket.io-client';

const code = process.argv[2];
const name = process.argv[3] || '机器人';
if (!code) { console.error('用法：node server/test/bot.js <房间码> [昵称]'); process.exit(1); }

const sock = io('http://localhost:3000');
const act = (action) => new Promise((res) => sock.emit('action', action, res));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
let busy = false;

sock.emit('joinRoom', { code, name }, (res) => {
  if (!res.ok) { console.error('加入失败：', res.error); process.exit(1); }
  console.log(`${name} 已加入房间 ${code}，座位 ${res.idx}`);
});

sock.on('state', async (s) => {
  if (busy || s.phase === 'ended') return;
  busy = true;
  try {
    // 需要弃牌时随机弃
    if (s.expect === 'discard' && s.pendingDiscards[s.you]) {
      const me = s.players[s.you];
      let owe = s.pendingDiscards[s.you];
      const res = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
      for (const r of Object.keys(res)) {
        const k = Math.min(owe, me.resources[r]);
        res[r] = k; owe -= k;
        if (!owe) break;
      }
      await act({ type: 'discard', resources: res });
      return;
    }
    // 别人发起交易：一律拒绝
    if (s.trade && s.trade.from !== s.you && !s.trade.responses[s.you]) {
      await act({ type: 'respondTrade', accept: false });
      return;
    }
    if (s.you !== s.current) return;
    await new Promise((r) => setTimeout(r, 700)); // 模拟思考，便于观察
    switch (s.expect) {
      case 'setupSettlement': await act({ type: 'placeSetupSettlement', vertex: pick(s.legal.settlements) }); break;
      case 'setupRoad': await act({ type: 'placeSetupRoad', edge: pick(s.legal.roads) }); break;
      case 'roll': await act({ type: 'roll' }); break;
      case 'robber': await act({ type: 'moveRobber', tile: pick(s.legal.robber) }); break;
      case 'steal': await act({ type: 'steal', target: pick(s.robberVictims) }); break;
      case 'freeRoad': await act({ type: 'buildRoad', edge: pick(s.legal.roads) }); break;
      case 'main': {
        // 能建就建，否则结束回合
        const me = s.players[s.you];
        const r = me.resources;
        if (s.legal.settlements?.length && r.wood && r.brick && r.wool && r.grain) {
          await act({ type: 'buildSettlement', vertex: pick(s.legal.settlements) });
        } else if (s.legal.cities?.length && r.grain >= 2 && r.ore >= 3) {
          await act({ type: 'buildCity', vertex: pick(s.legal.cities) });
        } else if (s.legal.roads?.length && r.wood && r.brick) {
          await act({ type: 'buildRoad', edge: pick(s.legal.roads) });
        } else {
          await act({ type: 'endTurn' });
        }
        break;
      }
    }
  } finally {
    busy = false;
  }
});

sock.on('disconnect', () => console.log('连接断开'));
