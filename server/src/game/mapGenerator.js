// 地图生成器：海岛模式（经典 19 格 + 海洋 + 9 港口）与陆地模式（37 格 + 内陆集市）
import {
  hexId, hexNeighbors, hexagonCoords, hexVertices, hexEdges, hexCenter,
} from '../../../shared/hex.js';

function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function repeat(item, n) { return Array.from({ length: n }, () => item); }

// 检查 6/8 数字标记不相邻
function hotNumbersOk(tiles) {
  const byId = new Map(tiles.map((t) => [hexId(t.q, t.r), t]));
  for (const t of tiles) {
    if (t.number !== 6 && t.number !== 8) continue;
    for (const n of hexNeighbors(t.q, t.r)) {
      const nb = byId.get(hexId(n.q, n.r));
      if (nb && (nb.number === 6 || nb.number === 8)) return false;
    }
  }
  return true;
}

// 给产出地块分配数字标记，重试直到满足 6/8 不相邻
function assignNumbers(tiles, tokenPool, rng) {
  const productive = tiles.filter((t) => t.terrain !== 'desert' && t.terrain !== 'market' && t.terrain !== 'sea');
  for (let attempt = 0; attempt < 2000; attempt++) {
    const tokens = shuffle(tokenPool, rng);
    productive.forEach((t, i) => { t.number = tokens[i]; });
    if (hotNumbersOk(productive)) return;
  }
  // 兜底：贪心交换修复（极少触发）
  throw new Error('无法生成满足 6/8 不相邻的数字布局');
}

// 海岸边（只属于一个陆地地块的边），按绕中心角度排序
function coastalEdges(landTiles) {
  const landSet = new Set(landTiles.map((t) => hexId(t.q, t.r)));
  const edgeCount = new Map();
  for (const t of landTiles) {
    for (const e of hexEdges(t.q, t.r)) {
      edgeCount.set(e, (edgeCount.get(e) || 0) + 1);
    }
  }
  // 同一条边若被两个陆地地块共享则非海岸
  const coast = [...edgeCount.entries()].filter(([, c]) => c === 1).map(([e]) => e);
  return coast.sort((a, b) => {
    const angle = (eid) => {
      const [va, vb] = eid.split('|');
      const pa = vertexPos(va); const pb = vertexPos(vb);
      return Math.atan2((pa.z + pb.z) / 2, (pa.x + pb.x) / 2);
    };
    return angle(a) - angle(b);
  });
}

function vertexPos(vid) {
  const [q, r, dir] = vid.split(',');
  const c = hexCenter(Number(q), Number(r), 1);
  return { x: c.x, z: c.z + (dir === 'N' ? -1 : 1) };
}

const ISLAND_TERRAIN_POOL = [
  ...repeat('forest', 4), ...repeat('pasture', 4), ...repeat('fields', 4),
  ...repeat('hills', 3), ...repeat('mountains', 3), 'desert',
];
const ISLAND_TOKENS = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
const PORT_POOL = ['any', 'any', 'any', 'any', 'wood', 'brick', 'wool', 'grain', 'ore'];

export function generateIslandMap(rng = Math.random) {
  const coords = hexagonCoords(2); // 19 格
  const terrains = shuffle(ISLAND_TERRAIN_POOL, rng);
  const tiles = coords.map((c, i) => ({
    id: hexId(c.q, c.r), q: c.q, r: c.r, terrain: terrains[i], number: null,
  }));
  assignNumbers(tiles, ISLAND_TOKENS, rng);

  // 外圈海洋（仅供渲染）
  const landIds = new Set(tiles.map((t) => t.id));
  const seaTiles = hexagonCoords(3)
    .filter((c) => !landIds.has(hexId(c.q, c.r)))
    .map((c) => ({ id: hexId(c.q, c.r), q: c.q, r: c.r, terrain: 'sea', number: null }));

  // 9 个港口：沿海岸边均匀取 9 条，各占 2 个顶点
  const coast = coastalEdges(tiles);
  const types = shuffle(PORT_POOL, rng);
  const step = coast.length / 9;
  const ports = types.map((type, i) => {
    const eid = coast[Math.floor(i * step)];
    return { edge: eid, vertices: eid.split('|'), type };
  });

  const robberTile = tiles.find((t) => t.terrain === 'desert').id;
  return { mode: 'island', tiles, seaTiles, ports, robberTile };
}

const LAND_TOKENS_BASE = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];

export function generateLandMap(rng = Math.random) {
  const coords = hexagonCoords(3); // 37 格
  // 2 沙漠 + 5 集市 + 30 产出地块（6 森 6 牧 6 麦 6 丘 6 山）
  const pool = [
    ...repeat('forest', 6), ...repeat('pasture', 6), ...repeat('fields', 6),
    ...repeat('hills', 6), ...repeat('mountains', 6),
    ...repeat('desert', 2), ...repeat('market', 5),
  ];
  let tiles;
  // 集市不放在最外圈（保持「内陆集市」），重试取布局
  for (let attempt = 0; ; attempt++) {
    const terrains = shuffle(pool, rng);
    tiles = coords.map((c, i) => ({
      id: hexId(c.q, c.r), q: c.q, r: c.r, terrain: terrains[i], number: null,
    }));
    const marketsInland = tiles
      .filter((t) => t.terrain === 'market')
      .every((t) => Math.max(Math.abs(t.q), Math.abs(t.r), Math.abs(t.q + t.r)) < 3);
    if (marketsInland || attempt > 500) break;
  }
  // 30 个产出地块的数字池：18 基础 + 12 追加（去掉 2/12 各一对之外的极端，整体平滑）
  const tokens = [...LAND_TOKENS_BASE, 3, 4, 5, 6, 8, 9, 10, 11, 4, 5, 9, 10];
  assignNumbers(tiles, tokens, rng);

  // 集市类型：1 个通用 3:1 + 4 个随机专属 2:1
  const marketTypes = shuffle(['any', ...shuffle(['wood', 'brick', 'wool', 'grain', 'ore'], rng).slice(0, 4)], rng);
  const markets = tiles
    .filter((t) => t.terrain === 'market')
    .map((t, i) => ({ tile: t.id, vertices: hexVertices(t.q, t.r), type: marketTypes[i] }));
  // 统一成 ports 结构供规则引擎使用（顶点 → 兑换率）
  const ports = markets.map((m) => ({ edge: null, tile: m.tile, vertices: m.vertices, type: m.type }));

  const robberTile = tiles.find((t) => t.terrain === 'desert').id;
  return { mode: 'land', tiles, seaTiles: [], ports, robberTile };
}

export function generateMap(mode, rng = Math.random) {
  return mode === 'land' ? generateLandMap(rng) : generateIslandMap(rng);
}
