// 六边形拓扑工具（尖顶 pointy-top，axial 坐标系）
// 顶点统一规范化为某个六边形的 N（上尖）或 S（下尖）顶点，保证全图唯一 id。
//
// 世界坐标约定：x 向东，z 向南（Three.js 的 x-z 平面）。
// 六边形 (q, r) 中心: x = SQRT3 * (q + r/2) * size, z = 1.5 * r * size

export const SQRT3 = Math.sqrt(3);

export function hexId(q, r) { return `${q},${r}`; }

export function parseHexId(id) {
  const [q, r] = id.split(',').map(Number);
  return { q, r };
}

export function hexCenter(q, r, size = 1) {
  return { x: SQRT3 * (q + r / 2) * size, z: 1.5 * r * size };
}

export function hexNeighbors(q, r) {
  return [
    { q: q + 1, r }, { q: q - 1, r },
    { q: q + 1, r: r - 1 }, { q, r: r - 1 },
    { q, r: r + 1 }, { q: q - 1, r: r + 1 },
  ];
}

export function hexDistance(a, b) {
  return (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
}

// ---- 顶点 ----

export function vertexId(q, r, dir) { return `${q},${r},${dir}`; }

export function parseVertexId(id) {
  const [q, r, dir] = id.split(',');
  return { q: Number(q), r: Number(r), dir };
}

// 六边形 (q,r) 的 6 个顶点，按顺时针（从正上方尖角开始）
export function hexVertices(q, r) {
  return [
    vertexId(q, r, 'N'),
    vertexId(q + 1, r - 1, 'S'),
    vertexId(q, r + 1, 'N'),
    vertexId(q, r, 'S'),
    vertexId(q - 1, r + 1, 'N'),
    vertexId(q, r - 1, 'S'),
  ];
}

// 与某顶点相邻的顶点（距离 1 条边）
export function vertexNeighbors(vid) {
  const { q, r, dir } = parseVertexId(vid);
  if (dir === 'N') {
    return [vertexId(q, r - 1, 'S'), vertexId(q + 1, r - 1, 'S'), vertexId(q + 1, r - 2, 'S')];
  }
  return [vertexId(q, r + 1, 'N'), vertexId(q - 1, r + 1, 'N'), vertexId(q - 1, r + 2, 'N')];
}

// 共享某顶点的（至多 3 个）六边形
export function vertexHexes(vid) {
  const { q, r, dir } = parseVertexId(vid);
  if (dir === 'N') {
    return [{ q, r }, { q, r: r - 1 }, { q: q + 1, r: r - 1 }];
  }
  return [{ q, r }, { q: q - 1, r: r + 1 }, { q, r: r + 1 }];
}

export function vertexPosition(vid, size = 1) {
  const { q, r, dir } = parseVertexId(vid);
  const c = hexCenter(q, r, size);
  return { x: c.x, z: c.z + (dir === 'N' ? -size : size) };
}

// ---- 边 ----
// 边 id = 两端顶点 id 排序后用 | 连接，天然唯一。

export function edgeId(vidA, vidB) {
  return vidA < vidB ? `${vidA}|${vidB}` : `${vidB}|${vidA}`;
}

export function edgeVertices(eid) {
  return eid.split('|');
}

// 六边形 (q,r) 的 6 条边
export function hexEdges(q, r) {
  const vs = hexVertices(q, r);
  return vs.map((v, i) => edgeId(v, vs[(i + 1) % 6]));
}

// 某顶点引出的（至多 3 条）边
export function vertexEdges(vid) {
  return vertexNeighbors(vid).map((n) => edgeId(vid, n));
}

// 与某条边相邻的边（共享一个端点）
export function edgeNeighbors(eid) {
  const [a, b] = edgeVertices(eid);
  const out = [];
  for (const v of [a, b]) {
    for (const e of vertexEdges(v)) if (e !== eid) out.push(e);
  }
  return out;
}

export function edgeMidpoint(eid, size = 1) {
  const [a, b] = edgeVertices(eid);
  const pa = vertexPosition(a, size);
  const pb = vertexPosition(b, size);
  return { x: (pa.x + pb.x) / 2, z: (pa.z + pb.z) / 2 };
}

export function edgeRotation(eid, size = 1) {
  const [a, b] = edgeVertices(eid);
  const pa = vertexPosition(a, size);
  const pb = vertexPosition(b, size);
  // 绕 y 轴的旋转角，使长边沿边方向
  return Math.atan2(-(pb.z - pa.z), pb.x - pa.x);
}

// 生成半径 radius 的六边形大地图坐标列表（radius=2 → 19 格经典布局）
export function hexagonCoords(radius) {
  const out = [];
  for (let q = -radius; q <= radius; q++) {
    for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) {
      out.push({ q, r });
    }
  }
  return out;
}
