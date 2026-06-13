import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateIslandMap, generateLandMap } from '../src/game/mapGenerator.js';
import { createGame, applyAction, victoryPoints, tradeRate, legalSettlementSpots, legalRoadSpots, autoCompleteTurn } from '../src/game/engine.js';
import { longestRoadLength } from '../src/game/longestRoad.js';
import { hexId, hexNeighbors, hexVertices, vertexNeighbors, edgeId, vertexEdges } from '../../shared/hex.js';

// 可复现的伪随机
function seededRng(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

test('海岛地图：19 块陆地、18 个数字、6/8 不相邻、9 个港口', () => {
  const map = generateIslandMap(seededRng(7));
  assert.equal(map.tiles.length, 19);
  assert.equal(map.tiles.filter((t) => t.terrain === 'desert').length, 1);
  const numbered = map.tiles.filter((t) => t.number !== null);
  assert.equal(numbered.length, 18);
  const byId = new Map(map.tiles.map((t) => [t.id, t]));
  for (const t of numbered) {
    if (t.number !== 6 && t.number !== 8) continue;
    for (const n of hexNeighbors(t.q, t.r)) {
      const nb = byId.get(hexId(n.q, n.r));
      if (nb) assert.ok(nb.number !== 6 && nb.number !== 8, '6/8 不能相邻');
    }
  }
  assert.equal(map.ports.length, 9);
  assert.equal(map.ports.filter((p) => p.type === 'any').length, 4);
});

test('陆地地图：37 块、含集市与 2 沙漠、无海洋', () => {
  const map = generateLandMap(seededRng(3));
  assert.equal(map.tiles.length, 37);
  assert.equal(map.tiles.filter((t) => t.terrain === 'desert').length, 2);
  assert.equal(map.tiles.filter((t) => t.terrain === 'market').length, 5);
  assert.equal(map.seaTiles.length, 0);
  assert.equal(map.ports.length, 5);
});

test('顶点拓扑：相邻关系对称', () => {
  const vid = '0,0,N';
  for (const n of vertexNeighbors(vid)) {
    assert.ok(vertexNeighbors(n).includes(vid), `${n} 应反向相邻 ${vid}`);
  }
  // 每个六边形 6 个顶点、顶点间构成环
  const vs = hexVertices(0, 0);
  assert.equal(new Set(vs).size, 6);
  for (let i = 0; i < 6; i++) {
    assert.ok(vertexNeighbors(vs[i]).includes(vs[(i + 1) % 6]), '六边形顶点应顺序相邻');
  }
});

test('初始放置：村庄间隔规则与道路连接校验', () => {
  const rng = seededRng(1);
  const state = createGame({ playerNames: ['甲', '乙'], rng });
  const spots = legalSettlementSpots(state, 0, true);
  const v1 = spots[0];
  assert.equal(applyAction(state, 0, { type: 'placeSetupSettlement', vertex: v1 }, rng).ok, true);
  // 距离规则：相邻顶点不可再放
  const adjacent = vertexNeighbors(v1)[0];
  assert.equal(applyAction(state, 0, { type: 'placeSetupRoad', edge: edgeId(v1, adjacent) }, rng).ok, true);
  // 轮到乙：尝试贴着甲的村庄放置应失败
  const res = applyAction(state, 1, { type: 'placeSetupSettlement', vertex: adjacent }, rng);
  assert.equal(res.ok, false);
});

test('完整初始放置后进入正式回合且第二村庄发资源', () => {
  const rng = seededRng(5);
  const state = createGame({ playerNames: ['甲', '乙', '丙'], rng });
  while (state.phase === 'setup') autoCompleteTurn(state, rng);
  assert.equal(state.phase, 'main');
  assert.equal(state.expect, 'roll');
  assert.equal(state.current, 0);
  // 每人 2 村庄 2 道路
  for (const p of state.players) {
    assert.equal(p.settlements.length, 2);
    assert.equal(p.roads.length, 2);
  }
});

test('最长道路：链长计算与他人建筑阻断', () => {
  // 直线 3 条边：N(0,0) - S(1,-1)... 用真实相邻顶点构造
  const a = '0,0,N';
  const b = vertexNeighbors(a)[0];
  const c = vertexNeighbors(b).find((v) => v !== a);
  const d = vertexNeighbors(c).find((v) => v !== b && vertexNeighbors(v).includes(c));
  const roads = [edgeId(a, b), edgeId(b, c), edgeId(c, d)];
  assert.equal(longestRoadLength(roads, () => null, 0), 3);
  // 中间顶点被对手建筑占据 → 切成两段
  const blocked = (v) => (v === b ? 1 : null);
  assert.equal(longestRoadLength(roads, blocked, 0), 2);
});

test('银行交易：默认 4:1 兑换率', () => {
  const rng = seededRng(9);
  const state = createGame({ playerNames: ['甲', '乙'], rng });
  while (state.phase === 'setup') autoCompleteTurn(state, rng);
  const p = state.players[0];
  state.expect = 'main';
  p.resources.wood = 4;
  assert.equal(tradeRate(state, 0, 'wood') <= 4, true);
  const rate = tradeRate(state, 0, 'wood');
  p.resources.wood = rate;
  const res = applyAction(state, 0, { type: 'bankTrade', give: 'wood', take: 'ore' }, rng);
  assert.equal(res.ok, true);
  assert.equal(p.resources.wood, 0);
  assert.equal(p.resources.ore >= 1, true);
});

test('掷出 7：超过 7 张手牌需弃一半，然后移动强盗', () => {
  const rng = seededRng(2);
  const state = createGame({ playerNames: ['甲', '乙'], rng });
  while (state.phase === 'setup') autoCompleteTurn(state, rng);
  state.players[1].resources = { wood: 4, brick: 4, wool: 0, grain: 0, ore: 0 };
  // 强制掷出 7：rng 两次返回使骰子为 3+4
  let calls = 0;
  const fixedRng = () => { calls++; return calls === 1 ? (2 / 6) : (3 / 6); };
  assert.equal(applyAction(state, 0, { type: 'roll' }, fixedRng).ok, true);
  assert.equal(state.expect, 'discard');
  assert.equal(state.pendingDiscards[1], 4);
  const res = applyAction(state, 1, { type: 'discard', resources: { wood: 2, brick: 2 } }, rng);
  assert.equal(res.ok, true);
  assert.equal(state.expect, 'robber');
  // 移动强盗到任一非当前陆地块
  const target = state.board.tiles.find((t) => t.terrain !== 'sea' && t.id !== state.board.robberTile);
  assert.equal(applyAction(state, 0, { type: 'moveRobber', tile: target.id }, rng).ok, true);
});

test('发展卡：当回合购买不可用，下回合可用；垄断收走资源', () => {
  const rng = seededRng(11);
  const state = createGame({ playerNames: ['甲', '乙'], rng });
  while (state.phase === 'setup') autoCompleteTurn(state, rng);
  state.expect = 'main';
  const p = state.players[0];
  p.resources = { wood: 0, brick: 0, wool: 1, grain: 1, ore: 1 };
  state.devDeck = ['monopoly'];
  assert.equal(applyAction(state, 0, { type: 'buyDevCard' }, rng).ok, true);
  assert.equal(p.newDevCards.monopoly, 1);
  // 当回合不可用
  assert.equal(applyAction(state, 0, { type: 'playDevCard', card: 'monopoly', resource: 'wood' }, rng).ok, false);
  // 结束回合再轮回来
  applyAction(state, 0, { type: 'endTurn' }, rng);
  state.expect = 'main'; state.current = 0;
  state.players[1].resources.wood = 3;
  const before = p.resources.wood;
  assert.equal(applyAction(state, 0, { type: 'playDevCard', card: 'monopoly', resource: 'wood' }, rng).ok, true);
  assert.equal(p.resources.wood, before + 3);
  assert.equal(state.players[1].resources.wood, 0);
});

test('城市升级与胜利判定', () => {
  const rng = seededRng(13);
  const state = createGame({ playerNames: ['甲', '乙'], rng });
  while (state.phase === 'setup') autoCompleteTurn(state, rng);
  state.expect = 'main'; state.current = 0;
  const p = state.players[0];
  const vid = p.settlements[0];
  p.resources = { wood: 0, brick: 0, wool: 0, grain: 2, ore: 3 };
  assert.equal(applyAction(state, 0, { type: 'buildCity', vertex: vid }, rng).ok, true);
  assert.equal(p.cities.length, 1);
  assert.equal(p.settlements.length, 1);
  assert.equal(victoryPoints(state, 0), 3); // 1 村 + 1 城
  // 直接塞胜利点卡到 10 分触发胜利
  p.devCards.victory = 7;
  p.resources = { wood: 1, brick: 1, wool: 0, grain: 0, ore: 0 };
  const spot = legalRoadSpots(state, 0)[0];
  applyAction(state, 0, { type: 'buildRoad', edge: spot }, rng);
  assert.equal(state.phase, 'ended');
  assert.equal(state.winner, 0);
});

test('玩家间交易：报价-接受-成交', () => {
  const rng = seededRng(17);
  const state = createGame({ playerNames: ['甲', '乙'], rng });
  while (state.phase === 'setup') autoCompleteTurn(state, rng);
  state.expect = 'main'; state.current = 0;
  state.players[0].resources = { wood: 2, brick: 0, wool: 0, grain: 0, ore: 0 };
  state.players[1].resources = { wood: 0, brick: 0, wool: 0, grain: 1, ore: 0 };
  assert.equal(applyAction(state, 0, { type: 'offerTrade', give: { wood: 2 }, get: { grain: 1 } }, rng).ok, true);
  assert.equal(applyAction(state, 1, { type: 'respondTrade', accept: true }, rng).ok, true);
  assert.equal(applyAction(state, 0, { type: 'finalizeTrade', with: 1 }, rng).ok, true);
  assert.equal(state.players[0].resources.grain, 1);
  assert.equal(state.players[1].resources.wood, 2);
  assert.equal(state.trade, null);
});

test('村庄需要连接道路（正式回合）', () => {
  const rng = seededRng(19);
  const state = createGame({ playerNames: ['甲', '乙'], rng });
  while (state.phase === 'setup') autoCompleteTurn(state, rng);
  state.expect = 'main'; state.current = 0;
  state.players[0].resources = { wood: 5, brick: 5, wool: 5, grain: 5, ore: 0 };
  const spots = legalSettlementSpots(state, 0, false);
  // 所有合法点都必须连接自己的道路
  for (const v of spots) {
    assert.ok(vertexEdges(v).some((e) => state.roadOwners[e] === 0));
  }
});
