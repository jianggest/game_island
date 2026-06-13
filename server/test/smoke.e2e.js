// 双人联机冒烟测试：通过真实 Socket.IO 连接驱动完整游戏流程
// 用法：先 npm start，再 node server/test/smoke.e2e.js
import { io } from 'socket.io-client';

const URL = 'http://localhost:3000';
const emit = (sock, ev, data) => new Promise((res) => sock.emit(ev, data, res));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name) {
  const sock = io(URL);
  const c = { name, sock, state: null };
  sock.on('state', (s) => { c.state = s; });
  return c;
}

function assert(cond, msg) {
  if (!cond) { console.error(`✖ ${msg}`); process.exit(1); }
  console.log(`✔ ${msg}`);
}

const a = client('小明');
const b = client('小红');

// 建房 + 加入
const created = await emit(a.sock, 'createRoom', { name: '小明', mapMode: 'island', maxPlayers: 2, turnSeconds: 0 });
assert(created.ok && created.code.length === 4, `创建房间成功，房间码 ${created.code}`);
const joined = await emit(b.sock, 'joinRoom', { code: created.code, name: '小红' });
assert(joined.ok && joined.idx === 1, '第二名玩家加入成功');

// 开局
const started = await emit(a.sock, 'startGame');
assert(started.ok, '房主开始游戏');
await sleep(200);
assert(a.state?.phase === 'setup' && a.state.expect === 'setupSettlement', '进入初始放置阶段');
assert(a.state.board.tiles.length === 19 && a.state.board.ports.length === 9, '海岛地图：19 地块 + 9 港口');
assert(a.state.players[1].resources === undefined, '他人手牌已脱敏');
assert(a.state.legal.settlements.length > 0, '收到合法放置点高亮数据');

// 蛇形初始放置：0,1,1,0
const order = [a, b, b, a];
for (const who of order) {
  await sleep(150);
  const st = who.state;
  const v = st.legal.settlements[0];
  const r1 = await emit(who.sock, 'action', { type: 'placeSetupSettlement', vertex: v });
  assert(r1.ok, `${who.name} 放置村庄`);
  await sleep(150);
  const e = who.state.legal.roads[0];
  const r2 = await emit(who.sock, 'action', { type: 'placeSetupRoad', edge: e });
  assert(r2.ok, `${who.name} 放置道路`);
}
await sleep(200);
assert(a.state.phase === 'main' && a.state.expect === 'roll', '初始放置完成，进入正式回合');

// 越权校验：非当前玩家不能掷骰
const cheat = await emit(b.sock, 'action', { type: 'roll' });
assert(!cheat.ok, '服务端拒绝非当前玩家掷骰');

// 掷骰 → 结束回合 → 轮转
const roll = await emit(a.sock, 'action', { type: 'roll' });
assert(roll.ok, '玩家 1 掷骰');
await sleep(150);
if (a.state.expect === 'discard' || a.state.expect === 'robber') {
  // 掷到 7：直接走强盗流程
  if (a.state.expect === 'robber') {
    const t = a.state.legal.robber[0];
    assert((await emit(a.sock, 'action', { type: 'moveRobber', tile: t })).ok, '移动强盗');
  }
}
await sleep(150);
if (a.state.expect === 'main') {
  const end = await emit(a.sock, 'action', { type: 'endTurn' });
  assert(end.ok, '结束回合');
  await sleep(150);
  assert(a.state.current === 1, '回合轮转到玩家 2');
}

// 断线重连
b.sock.disconnect();
await sleep(300);
const b2 = io(URL);
const resumed = await new Promise((res) => {
  b2.emit('resume', { code: created.code, playerKey: joined.playerKey }, res);
});
assert(resumed.ok && resumed.idx === 1, '断线后凭 playerKey 重连恢复座位');

console.log('\n全部冒烟测试通过 🎉');
process.exit(0);
