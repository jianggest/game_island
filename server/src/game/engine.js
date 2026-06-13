// 规则引擎：服务端权威。所有函数操作纯 JSON 可序列化的 state，便于测试与同步。
import {
  RESOURCES, RESOURCE_NAMES, TERRAIN_PRODUCE, COSTS, PIECE_LIMITS,
  DEV_DECK_COMPOSITION, DEV_CARDS, PLAYER_COLORS, PLAYER_COLOR_NAMES,
  VICTORY_POINTS_TO_WIN, BANK_RESOURCE_COUNT, DISCARD_THRESHOLD,
} from '../../../shared/constants.js';
import {
  hexId, hexVertices, vertexHexes, vertexNeighbors, vertexEdges,
  edgeVertices,
} from '../../../shared/hex.js';
import { generateMap } from './mapGenerator.js';
import { longestRoadLength } from './longestRoad.js';

const zeroResources = () => ({ wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 });
const total = (res) => RESOURCES.reduce((s, r) => s + (res[r] || 0), 0);

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function buildDevDeck(rng) {
  const deck = [];
  for (const [card, n] of Object.entries(DEV_DECK_COMPOSITION)) {
    for (let i = 0; i < n; i++) deck.push(card);
  }
  return shuffle(deck, rng);
}

// 蛇形顺序：0..n-1 然后 n-1..0
function snakeOrder(n) {
  const fwd = Array.from({ length: n }, (_, i) => i);
  return [...fwd, ...fwd.slice().reverse()];
}

export function createGame({ mapMode = 'island', playerNames, rng = Math.random }) {
  const board = generateMap(mapMode, rng);
  const players = playerNames.map((name, i) => ({
    name,
    color: PLAYER_COLORS[i],
    colorName: PLAYER_COLOR_NAMES[i],
    resources: zeroResources(),
    devCards: { knight: 0, victory: 0, monopoly: 0, plenty: 0, roadBuilding: 0 },
    newDevCards: { knight: 0, victory: 0, monopoly: 0, plenty: 0, roadBuilding: 0 },
    knightsPlayed: 0,
    settlements: [],
    cities: [],
    roads: [],
  }));
  const state = {
    mapMode,
    board,
    players,
    bank: { wood: BANK_RESOURCE_COUNT, brick: BANK_RESOURCE_COUNT, wool: BANK_RESOURCE_COUNT, grain: BANK_RESOURCE_COUNT, ore: BANK_RESOURCE_COUNT },
    devDeck: buildDevDeck(rng),
    buildings: {},   // vid -> { player, type: 'settlement'|'city' }
    roadOwners: {},  // eid -> playerIdx
    phase: 'setup',
    expect: 'setupSettlement',
    current: 0,
    turn: 0,
    dice: null,
    setup: { order: snakeOrder(players.length), step: 0, lastSettlement: null },
    pendingDiscards: {},
    robberVictims: null,
    freeRoads: 0,
    devPlayedThisTurn: false,
    trade: null,
    longestRoad: { owner: null, length: 0 },
    largestArmy: { owner: null, count: 0 },
    winner: null,
    log: [],
  };
  state.current = state.setup.order[0];
  log(state, `游戏开始！地图：${mapMode === 'island' ? '海岛模式' : '陆地模式'}，请按顺序放置初始村庄。`);
  return state;
}

function log(state, msg) {
  state.log.push(msg);
  if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
}

const fail = (error) => ({ ok: false, error });
const succeed = () => ({ ok: true });

// ---- 拓扑/校验辅助 ----

function landTileSet(state) {
  return new Set(state.board.tiles.filter((t) => t.terrain !== 'sea').map((t) => t.id));
}

function vertexOnLand(state, vid) {
  const land = landTileSet(state);
  return vertexHexes(vid).some((h) => land.has(hexId(h.q, h.r)));
}

function edgeOnLand(state, eid) {
  const land = landTileSet(state);
  const [a, b] = edgeVertices(eid);
  const hexesA = vertexHexes(a).map((h) => hexId(h.q, h.r));
  const hexesB = new Set(vertexHexes(b).map((h) => hexId(h.q, h.r)));
  return hexesA.some((h) => hexesB.has(h) && land.has(h));
}

function distanceRuleOk(state, vid) {
  if (state.buildings[vid]) return false;
  return vertexNeighbors(vid).every((n) => !state.buildings[n]);
}

function canPlaceSetupSettlement(state, vid) {
  return vertexOnLand(state, vid) && distanceRuleOk(state, vid);
}

function settlementConnected(state, playerIdx, vid) {
  return vertexEdges(vid).some((e) => state.roadOwners[e] === playerIdx);
}

function canPlaceRoad(state, playerIdx, eid) {
  if (state.roadOwners[eid] !== undefined) return false;
  if (!edgeOnLand(state, eid)) return false;
  for (const v of edgeVertices(eid)) {
    const b = state.buildings[v];
    if (b && b.player === playerIdx) return true;
    // 经由己方道路延伸，但顶点被他人建筑占据时不能穿过
    if (b && b.player !== playerIdx) continue;
    if (vertexEdges(v).some((e2) => e2 !== eid && state.roadOwners[e2] === playerIdx)) return true;
  }
  return false;
}

function canAfford(player, cost) {
  return Object.entries(cost).every(([r, n]) => player.resources[r] >= n);
}

function pay(state, player, cost) {
  for (const [r, n] of Object.entries(cost)) {
    player.resources[r] -= n;
    state.bank[r] += n;
  }
}

function bankGive(state, player, resource, n) {
  const given = Math.min(n, state.bank[resource]);
  state.bank[resource] -= given;
  player.resources[resource] += given;
  return given;
}

// ---- 计分 ----

export function victoryPoints(state, idx) {
  const p = state.players[idx];
  let vp = p.settlements.length + p.cities.length * 2 + p.devCards.victory + p.newDevCards.victory;
  if (state.longestRoad.owner === idx) vp += 2;
  if (state.largestArmy.owner === idx) vp += 2;
  return vp;
}

function checkWin(state) {
  const idx = state.current;
  if (state.phase !== 'main') return;
  if (victoryPoints(state, idx) >= VICTORY_POINTS_TO_WIN) {
    state.phase = 'ended';
    state.expect = 'ended';
    state.winner = idx;
    log(state, `🏆 ${state.players[idx].name} 达到 ${victoryPoints(state, idx)} 分，获得胜利！`);
  }
}

function recomputeLongestRoad(state) {
  const blockerAt = (vid) => (state.buildings[vid] ? state.buildings[vid].player : null);
  const lengths = state.players.map((p, i) => longestRoadLength(p.roads, blockerAt, i));
  const { owner } = state.longestRoad;
  const max = Math.max(...lengths);
  if (max < 5) {
    if (owner !== null) log(state, `最长道路头衔失效（无人达到 5 段）。`);
    state.longestRoad = { owner: null, length: 0 };
    return;
  }
  // 现持有者只要不被严格超越就保留
  if (owner !== null && lengths[owner] >= 5 && lengths[owner] >= max) {
    state.longestRoad.length = lengths[owner];
    return;
  }
  const top = lengths.map((l, i) => [l, i]).filter(([l]) => l === max);
  if (top.length === 1) {
    const newOwner = top[0][1];
    if (newOwner !== owner) log(state, `${state.players[newOwner].name} 夺得最长道路（${max} 段，+2 分）！`);
    state.longestRoad = { owner: newOwner, length: max };
  } else if (owner !== null && lengths[owner] < max) {
    // 多人并列超越原持有者：头衔悬空（官方规则）
    state.longestRoad = { owner: null, length: 0 };
    log(state, `最长道路并列，头衔悬空。`);
  }
}

function updateLargestArmy(state, idx) {
  const p = state.players[idx];
  if (p.knightsPlayed >= 3 && p.knightsPlayed > state.largestArmy.count) {
    if (state.largestArmy.owner !== idx) {
      log(state, `${p.name} 夺得最大骑士团（${p.knightsPlayed} 骑士，+2 分）！`);
    }
    state.largestArmy = { owner: idx, count: p.knightsPlayed };
  }
}

// ---- 港口兑换率 ----

export function tradeRate(state, playerIdx, resource) {
  let rate = 4;
  for (const port of state.board.ports) {
    const touches = port.vertices.some((v) => {
      const b = state.buildings[v];
      return b && b.player === playerIdx;
    });
    if (!touches) continue;
    if (port.type === 'any') rate = Math.min(rate, 3);
    else if (port.type === resource) rate = Math.min(rate, 2);
  }
  return rate;
}

// ---- 掷骰与产出 ----

function produce(state, roll) {
  // 官方银行短缺规则：某资源不够分且多于一名玩家需要时，该资源本轮无人获得
  const demand = {}; // resource -> Map(playerIdx -> n)
  for (const tile of state.board.tiles) {
    if (tile.number !== roll || tile.id === state.board.robberTile) continue;
    const res = TERRAIN_PRODUCE[tile.terrain];
    if (!res) continue;
    for (const vid of hexVertices(tile.q, tile.r)) {
      const b = state.buildings[vid];
      if (!b) continue;
      const n = b.type === 'city' ? 2 : 1;
      demand[res] = demand[res] || new Map();
      demand[res].set(b.player, (demand[res].get(b.player) || 0) + n);
    }
  }
  const gains = state.players.map(() => zeroResources());
  for (const [res, byPlayer] of Object.entries(demand)) {
    const need = [...byPlayer.values()].reduce((a, b) => a + b, 0);
    if (need > state.bank[res] && byPlayer.size > 1) {
      log(state, `银行的${RESOURCE_NAMES[res]}不足，本轮该资源无人获得。`);
      continue;
    }
    for (const [idx, n] of byPlayer) {
      gains[idx][res] += bankGive(state, state.players[idx], res, n);
    }
  }
  const parts = [];
  gains.forEach((g, i) => {
    const got = RESOURCES.filter((r) => g[r] > 0).map((r) => `${RESOURCE_NAMES[r]}×${g[r]}`);
    if (got.length) parts.push(`${state.players[i].name} 获得 ${got.join('、')}`);
  });
  log(state, parts.length ? parts.join('；') : '本次掷骰没有资源产出。');
}

function robberVictimsOn(state, tileId, moverIdx) {
  const tile = state.board.tiles.find((t) => t.id === tileId);
  const victims = new Set();
  for (const vid of hexVertices(tile.q, tile.r)) {
    const b = state.buildings[vid];
    if (b && b.player !== moverIdx && total(state.players[b.player].resources) > 0) {
      victims.add(b.player);
    }
  }
  return [...victims];
}

function stealRandom(state, fromIdx, toIdx, rng) {
  const from = state.players[fromIdx];
  const pool = RESOURCES.flatMap((r) => Array(from.resources[r]).fill(r));
  if (pool.length === 0) return;
  const r = pool[Math.floor(rng() * pool.length)];
  from.resources[r] -= 1;
  state.players[toIdx].resources[r] += 1;
  log(state, `${state.players[toIdx].name} 从 ${from.name} 手中抢走 1 张资源。`);
}

// ---- 初始放置 ----

function grantSetupResources(state, playerIdx, vid) {
  const p = state.players[playerIdx];
  const got = [];
  for (const h of vertexHexes(vid)) {
    const tile = state.board.tiles.find((t) => t.id === hexId(h.q, h.r));
    const res = tile && TERRAIN_PRODUCE[tile.terrain];
    if (res) { bankGive(state, p, res, 1); got.push(RESOURCE_NAMES[res]); }
  }
  if (got.length) log(state, `${p.name} 的第二座村庄获得初始资源：${got.join('、')}。`);
}

function advanceSetup(state) {
  const s = state.setup;
  s.step += 1;
  if (s.step >= s.order.length) {
    state.phase = 'main';
    state.expect = 'roll';
    state.current = 0;
    state.turn = 1;
    log(state, `初始放置完成，进入正式回合。${state.players[0].name} 先行动。`);
    return;
  }
  state.current = s.order[s.step];
  state.expect = 'setupSettlement';
  s.lastSettlement = null;
}

// ---- 动作处理主入口 ----

export function applyAction(state, playerIdx, action, rng = Math.random) {
  if (state.phase === 'ended') return fail('游戏已结束');
  const p = state.players[playerIdx];
  if (!p) return fail('无效玩家');
  const isCurrent = playerIdx === state.current;
  const type = action.type;

  // 非当前玩家允许的动作：弃牌、响应交易
  if (!isCurrent && type !== 'discard' && type !== 'respondTrade') {
    return fail('还没轮到你行动');
  }

  switch (type) {
    case 'placeSetupSettlement': {
      if (state.expect !== 'setupSettlement') return fail('当前不是放置村庄阶段');
      const vid = action.vertex;
      if (!canPlaceSetupSettlement(state, vid)) return fail('该位置不能放置村庄（需在陆地且与其他建筑间隔 2 条边）');
      state.buildings[vid] = { player: playerIdx, type: 'settlement' };
      p.settlements.push(vid);
      state.setup.lastSettlement = vid;
      // 第二轮的村庄获得相邻资源
      if (state.setup.step >= state.players.length) grantSetupResources(state, playerIdx, vid);
      state.expect = 'setupRoad';
      log(state, `${p.name} 放置了初始村庄。`);
      return succeed();
    }

    case 'placeSetupRoad': {
      if (state.expect !== 'setupRoad') return fail('当前不是放置道路阶段');
      const eid = action.edge;
      if (state.roadOwners[eid] !== undefined || !edgeOnLand(state, eid)) return fail('该位置不能放置道路');
      if (!edgeVertices(eid).includes(state.setup.lastSettlement)) return fail('初始道路必须连接刚放置的村庄');
      state.roadOwners[eid] = playerIdx;
      p.roads.push(eid);
      log(state, `${p.name} 放置了初始道路。`);
      advanceSetup(state);
      return succeed();
    }

    case 'roll': {
      if (state.expect !== 'roll') return fail('当前不能掷骰');
      const d1 = 1 + Math.floor(rng() * 6);
      const d2 = 1 + Math.floor(rng() * 6);
      state.dice = [d1, d2];
      const roll = d1 + d2;
      log(state, `${p.name} 掷出了 ${d1} + ${d2} = ${roll}。`);
      if (roll === 7) {
        state.pendingDiscards = {};
        state.players.forEach((pl, i) => {
          const t = total(pl.resources);
          if (t > DISCARD_THRESHOLD) state.pendingDiscards[i] = Math.floor(t / 2);
        });
        if (Object.keys(state.pendingDiscards).length > 0) {
          state.expect = 'discard';
          const names = Object.keys(state.pendingDiscards).map((i) => state.players[i].name).join('、');
          log(state, `掷出 7！${names} 需要弃掉一半手牌。`);
        } else {
          state.expect = 'robber';
          log(state, `掷出 7！${p.name} 移动强盗。`);
        }
      } else {
        produce(state, roll);
        state.expect = 'main';
      }
      return succeed();
    }

    case 'discard': {
      const owe = state.pendingDiscards[playerIdx];
      if (state.expect !== 'discard' || !owe) return fail('你不需要弃牌');
      const res = action.resources || {};
      const n = total(res);
      if (n !== owe) return fail(`需要弃掉恰好 ${owe} 张资源`);
      if (!RESOURCES.every((r) => (res[r] || 0) <= p.resources[r])) return fail('资源不足');
      for (const r of RESOURCES) {
        const k = res[r] || 0;
        p.resources[r] -= k;
        state.bank[r] += k;
      }
      delete state.pendingDiscards[playerIdx];
      log(state, `${p.name} 弃掉了 ${n} 张资源。`);
      if (Object.keys(state.pendingDiscards).length === 0) {
        state.expect = 'robber';
        log(state, `${state.players[state.current].name} 移动强盗。`);
      }
      return succeed();
    }

    case 'moveRobber': {
      if (state.expect !== 'robber') return fail('当前不能移动强盗');
      const tile = state.board.tiles.find((t) => t.id === action.tile);
      if (!tile || tile.terrain === 'sea') return fail('强盗只能放在陆地地块上');
      if (tile.id === state.board.robberTile) return fail('强盗必须移动到新的地块');
      state.board.robberTile = tile.id;
      log(state, `${p.name} 将强盗移到了新地块。`);
      const victims = robberVictimsOn(state, tile.id, playerIdx);
      if (victims.length === 0) {
        state.expect = 'main';
      } else if (victims.length === 1) {
        stealRandom(state, victims[0], playerIdx, rng);
        state.expect = 'main';
      } else {
        state.robberVictims = victims;
        state.expect = 'steal';
      }
      return succeed();
    }

    case 'steal': {
      if (state.expect !== 'steal') return fail('当前不能抢夺');
      if (!state.robberVictims.includes(action.target)) return fail('只能抢夺强盗地块旁的玩家');
      stealRandom(state, action.target, playerIdx, rng);
      state.robberVictims = null;
      state.expect = 'main';
      return succeed();
    }

    case 'buildRoad': {
      const free = state.expect === 'freeRoad';
      if (state.expect !== 'main' && !free) return fail('当前不能建造');
      if (p.roads.length >= PIECE_LIMITS.road) return fail('道路棋子已用完（上限 15）');
      if (!free && !canAfford(p, COSTS.road)) return fail('资源不足：道路需要 木材+砖块');
      if (!canPlaceRoad(state, playerIdx, action.edge)) return fail('该位置不能建造道路（需连接你的建筑或道路）');
      if (!free) pay(state, p, COSTS.road);
      state.roadOwners[action.edge] = playerIdx;
      p.roads.push(action.edge);
      log(state, `${p.name} 建造了一条道路${free ? '（修路卡）' : ''}。`);
      if (free) {
        state.freeRoads -= 1;
        if (state.freeRoads <= 0 || p.roads.length >= PIECE_LIMITS.road) state.expect = 'main';
      }
      recomputeLongestRoad(state);
      checkWin(state);
      return succeed();
    }

    case 'buildSettlement': {
      if (state.expect !== 'main') return fail('当前不能建造');
      if (p.settlements.length >= PIECE_LIMITS.settlement) return fail('村庄棋子已用完（上限 5）');
      if (!canAfford(p, COSTS.settlement)) return fail('资源不足：村庄需要 木材+砖块+羊毛+谷物');
      const vid = action.vertex;
      if (!canPlaceSetupSettlement(state, vid)) return fail('该位置不能放置村庄（间隔规则）');
      if (!settlementConnected(state, playerIdx, vid)) return fail('村庄必须连接你的道路');
      pay(state, p, COSTS.settlement);
      state.buildings[vid] = { player: playerIdx, type: 'settlement' };
      p.settlements.push(vid);
      log(state, `${p.name} 建造了一座村庄。`);
      recomputeLongestRoad(state); // 新村庄可能切断他人道路
      checkWin(state);
      return succeed();
    }

    case 'buildCity': {
      if (state.expect !== 'main') return fail('当前不能建造');
      if (p.cities.length >= PIECE_LIMITS.city) return fail('城市棋子已用完（上限 4）');
      if (!canAfford(p, COSTS.city)) return fail('资源不足：城市需要 2谷物+3矿石');
      const vid = action.vertex;
      const b = state.buildings[vid];
      if (!b || b.player !== playerIdx || b.type !== 'settlement') return fail('只能将自己的村庄升级为城市');
      pay(state, p, COSTS.city);
      b.type = 'city';
      p.settlements.splice(p.settlements.indexOf(vid), 1);
      p.cities.push(vid);
      log(state, `${p.name} 将村庄升级为城市！`);
      checkWin(state);
      return succeed();
    }

    case 'buyDevCard': {
      if (state.expect !== 'main') return fail('当前不能购买');
      if (state.devDeck.length === 0) return fail('发展卡已售罄');
      if (!canAfford(p, COSTS.devCard)) return fail('资源不足：发展卡需要 羊毛+谷物+矿石');
      pay(state, p, COSTS.devCard);
      const card = state.devDeck.pop();
      p.newDevCards[card] += 1;
      log(state, `${p.name} 购买了一张发展卡。`);
      checkWin(state); // 胜利点卡可直接致胜
      return succeed();
    }

    case 'playDevCard': {
      if (state.expect !== 'main') return fail('当前不能使用发展卡');
      const card = action.card;
      if (!DEV_CARDS[card] || card === 'victory') return fail('无效的发展卡');
      if (state.devPlayedThisTurn) return fail('每回合只能使用一张发展卡');
      if (p.devCards[card] < 1) return fail('你没有这张卡（本回合购买的卡需下回合才能使用）');
      p.devCards[card] -= 1;
      state.devPlayedThisTurn = true;
      if (card === 'knight') {
        p.knightsPlayed += 1;
        updateLargestArmy(state, playerIdx);
        state.expect = 'robber';
        log(state, `${p.name} 打出骑士！移动强盗。`);
        checkWin(state);
      } else if (card === 'monopoly') {
        const r = action.resource;
        if (!RESOURCES.includes(r)) return fail('需要指定垄断的资源');
        let taken = 0;
        state.players.forEach((pl, i) => {
          if (i === playerIdx) return;
          taken += pl.resources[r];
          p.resources[r] += pl.resources[r];
          pl.resources[r] = 0;
        });
        log(state, `${p.name} 打出垄断，收走所有人的${RESOURCE_NAMES[r]}（共 ${taken} 张）！`);
      } else if (card === 'plenty') {
        const picks = [action.first, action.second];
        if (!picks.every((r) => RESOURCES.includes(r))) return fail('需要指定两种资源');
        for (const r of picks) bankGive(state, p, r, 1);
        log(state, `${p.name} 打出丰收，从银行获得 ${RESOURCE_NAMES[picks[0]]} 和 ${RESOURCE_NAMES[picks[1]]}。`);
      } else if (card === 'roadBuilding') {
        const room = PIECE_LIMITS.road - p.roads.length;
        if (room <= 0) return fail('道路棋子已用完');
        state.freeRoads = Math.min(2, room);
        state.expect = 'freeRoad';
        log(state, `${p.name} 打出修路卡，可免费建造 ${state.freeRoads} 条道路。`);
      }
      return succeed();
    }

    case 'skipFreeRoads': {
      if (state.expect !== 'freeRoad') return fail('当前没有免费道路可放弃');
      state.freeRoads = 0;
      state.expect = 'main';
      return succeed();
    }

    case 'bankTrade': {
      if (state.expect !== 'main') return fail('当前不能交易');
      const { give, take } = action;
      if (!RESOURCES.includes(give) || !RESOURCES.includes(take) || give === take) return fail('无效交易');
      const rate = tradeRate(state, playerIdx, give);
      if (p.resources[give] < rate) return fail(`兑换率 ${rate}:1，${RESOURCE_NAMES[give]}不足`);
      if (state.bank[take] < 1) return fail(`银行没有${RESOURCE_NAMES[take]}了`);
      p.resources[give] -= rate; state.bank[give] += rate;
      bankGive(state, p, take, 1);
      log(state, `${p.name} 以 ${rate}:1 用${RESOURCE_NAMES[give]}换得 1 ${RESOURCE_NAMES[take]}。`);
      return succeed();
    }

    case 'offerTrade': {
      if (state.expect !== 'main') return fail('当前不能交易');
      if (state.trade) return fail('已有交易在进行中');
      const { give, get } = action;
      if (total(give) === 0 || total(get) === 0) return fail('交易双方都需要给出资源');
      if (!RESOURCES.every((r) => (give[r] || 0) <= p.resources[r])) return fail('你没有足够的资源用于交易');
      state.trade = { from: playerIdx, give, get, responses: {} };
      const fmt = (o) => RESOURCES.filter((r) => o[r] > 0).map((r) => `${RESOURCE_NAMES[r]}×${o[r]}`).join('、');
      log(state, `${p.name} 发起交易：以 ${fmt(give)} 换 ${fmt(get)}。`);
      return succeed();
    }

    case 'respondTrade': {
      const t = state.trade;
      if (!t) return fail('没有进行中的交易');
      if (playerIdx === t.from) return fail('不能响应自己的交易');
      if (action.accept) {
        if (!RESOURCES.every((r) => (t.get[r] || 0) <= p.resources[r])) return fail('你的资源不足以接受该交易');
        t.responses[playerIdx] = 'accept';
        log(state, `${p.name} 接受了交易报价。`);
      } else {
        t.responses[playerIdx] = 'decline';
        log(state, `${p.name} 拒绝了交易报价。`);
      }
      return succeed();
    }

    case 'finalizeTrade': {
      const t = state.trade;
      if (!t || t.from !== playerIdx) return fail('没有你发起的交易');
      const other = state.players[action.with];
      if (t.responses[action.with] !== 'accept') return fail('对方尚未接受交易');
      if (!RESOURCES.every((r) => (t.give[r] || 0) <= p.resources[r])) { state.trade = null; return fail('你的资源已不足'); }
      if (!RESOURCES.every((r) => (t.get[r] || 0) <= other.resources[r])) { state.trade = null; return fail('对方的资源已不足'); }
      for (const r of RESOURCES) {
        p.resources[r] += (t.get[r] || 0) - (t.give[r] || 0);
        other.resources[r] += (t.give[r] || 0) - (t.get[r] || 0);
      }
      log(state, `${p.name} 与 ${other.name} 完成了交易。`);
      state.trade = null;
      return succeed();
    }

    case 'cancelTrade': {
      if (!state.trade || state.trade.from !== playerIdx) return fail('没有你发起的交易');
      state.trade = null;
      log(state, `${p.name} 取消了交易。`);
      return succeed();
    }

    case 'endTurn': {
      if (state.expect !== 'main') return fail('当前不能结束回合');
      // 本回合购买的发展卡转入可用
      for (const c of Object.keys(p.devCards)) {
        p.devCards[c] += p.newDevCards[c];
        p.newDevCards[c] = 0;
      }
      state.trade = null;
      state.devPlayedThisTurn = false;
      state.dice = null;
      state.current = (state.current + 1) % state.players.length;
      state.turn += 1;
      state.expect = 'roll';
      log(state, `轮到 ${state.players[state.current].name} 的回合。`);
      return succeed();
    }

    default:
      return fail(`未知动作：${type}`);
  }
}

// ---- 合法位置枚举（供客户端高亮与托管使用）----

export function legalSettlementSpots(state, playerIdx, setup = false) {
  const spots = new Set();
  for (const t of state.board.tiles) {
    if (t.terrain === 'sea') continue;
    for (const v of hexVertices(t.q, t.r)) {
      if (!canPlaceSetupSettlement(state, v)) continue;
      if (setup || settlementConnected(state, playerIdx, v)) spots.add(v);
    }
  }
  return [...spots];
}

export function legalRoadSpots(state, playerIdx, setupSettlement = null) {
  if (setupSettlement) {
    return vertexEdges(setupSettlement).filter(
      (e) => state.roadOwners[e] === undefined && edgeOnLand(state, e),
    );
  }
  const spots = new Set();
  const p = state.players[playerIdx];
  const seeds = [...p.roads.flatMap((e) => edgeVertices(e)), ...p.settlements, ...p.cities];
  for (const v of seeds) {
    for (const e of vertexEdges(v)) {
      if (canPlaceRoad(state, playerIdx, e)) spots.add(e);
    }
  }
  return [...spots];
}

// ---- 超时/托管：自动完成当前待决动作直到回合结束 ----

export function autoCompleteTurn(state, rng = Math.random) {
  let guard = 0;
  while (state.phase !== 'ended' && guard++ < 50) {
    const idx = state.current;
    switch (state.expect) {
      case 'setupSettlement': {
        const spots = legalSettlementSpots(state, idx, true);
        applyAction(state, idx, { type: 'placeSetupSettlement', vertex: spots[Math.floor(rng() * spots.length)] }, rng);
        break;
      }
      case 'setupRoad': {
        const spots = legalRoadSpots(state, idx, state.setup.lastSettlement);
        applyAction(state, idx, { type: 'placeSetupRoad', edge: spots[Math.floor(rng() * spots.length)] }, rng);
        return; // 初始放置每次只代放一组
      }
      case 'roll':
        applyAction(state, idx, { type: 'roll' }, rng);
        break;
      case 'discard': {
        for (const k of Object.keys(state.pendingDiscards)) {
          const i = Number(k);
          const pl = state.players[i];
          const owe = state.pendingDiscards[k];
          const res = zeroResources();
          let left = owe;
          const pool = RESOURCES.flatMap((r) => Array(pl.resources[r]).fill(r));
          for (const r of shuffle(pool, rng)) {
            if (left === 0) break;
            res[r] += 1; left -= 1;
          }
          applyAction(state, i, { type: 'discard', resources: res }, rng);
        }
        break;
      }
      case 'robber': {
        const land = state.board.tiles.filter((t) => t.terrain !== 'sea' && t.id !== state.board.robberTile);
        applyAction(state, idx, { type: 'moveRobber', tile: land[Math.floor(rng() * land.length)].id }, rng);
        break;
      }
      case 'steal':
        applyAction(state, idx, { type: 'steal', target: state.robberVictims[0] }, rng);
        break;
      case 'freeRoad':
        applyAction(state, idx, { type: 'skipFreeRoads' }, rng);
        break;
      case 'main':
        applyAction(state, idx, { type: 'endTurn' }, rng);
        return;
      default:
        return;
    }
  }
}

// 当前玩家可操作的合法位置（供客户端高亮）
export function legalSpotsFor(state, viewerIdx) {
  if (state.phase === 'ended' || viewerIdx !== state.current) return null;
  switch (state.expect) {
    case 'setupSettlement':
      return { settlements: legalSettlementSpots(state, viewerIdx, true) };
    case 'setupRoad':
      return { roads: legalRoadSpots(state, viewerIdx, state.setup.lastSettlement) };
    case 'main':
    case 'freeRoad':
      return {
        roads: legalRoadSpots(state, viewerIdx),
        settlements: state.expect === 'main' ? legalSettlementSpots(state, viewerIdx, false) : [],
        cities: state.expect === 'main' ? state.players[viewerIdx].settlements.slice() : [],
      };
    case 'robber':
      return {
        robber: state.board.tiles
          .filter((t) => t.terrain !== 'sea' && t.id !== state.board.robberTile)
          .map((t) => t.id),
      };
    default:
      return null;
  }
}

// ---- 视角脱敏：隐藏他人手牌与发展卡内容 ----

export function stateForViewer(state, viewerIdx) {
  const devTotal = (cards) => Object.values(cards).reduce((a, b) => a + b, 0);
  return {
    ...state,
    devDeck: undefined,
    devDeckCount: state.devDeck.length,
    players: state.players.map((p, i) => {
      const pub = {
        name: p.name, color: p.color, colorName: p.colorName,
        knightsPlayed: p.knightsPlayed,
        settlements: p.settlements, cities: p.cities, roads: p.roads,
        handCount: total(p.resources),
        devCardCount: devTotal(p.devCards) + devTotal(p.newDevCards),
        vp: victoryPoints(state, i),
        connected: p.connected,
      };
      if (i === viewerIdx || state.phase === 'ended') {
        pub.resources = p.resources;
        pub.devCards = p.devCards;
        pub.newDevCards = p.newDevCards;
      }
      return pub;
    }),
    you: viewerIdx,
    tradeRates: viewerIdx >= 0
      ? Object.fromEntries(RESOURCES.map((r) => [r, tradeRate(state, viewerIdx, r)]))
      : undefined,
  };
}
