// 最长道路算法：在玩家的道路边集合上找最长简单路径（按边不重复），
// 对手的建筑会切断通过该顶点的连续性。
import { edgeVertices } from '../../../shared/hex.js';

/**
 * @param {string[]} roadEdges 该玩家所有道路的边 id
 * @param {(vid: string) => number|null} blockerAt 顶点上他人建筑的归属（无则 null）
 * @param {number} playerIdx
 * @returns {number} 最长连续道路长度
 */
export function longestRoadLength(roadEdges, blockerAt, playerIdx) {
  if (roadEdges.length === 0) return 0;
  // 顶点 → 与之相连的己方边
  const adj = new Map();
  for (const e of roadEdges) {
    for (const v of edgeVertices(e)) {
      if (!adj.has(v)) adj.set(v, []);
      adj.get(v).push(e);
    }
  }
  const blocked = (v) => {
    const owner = blockerAt(v);
    return owner !== null && owner !== playerIdx;
  };

  let best = 0;
  const used = new Set();
  const dfs = (vertex, length) => {
    best = Math.max(best, length);
    if (blocked(vertex)) return; // 对手建筑切断道路，不能继续延伸
    for (const e of adj.get(vertex) || []) {
      if (used.has(e)) continue;
      used.add(e);
      const [a, b] = edgeVertices(e);
      dfs(a === vertex ? b : a, length + 1);
      used.delete(e);
    }
  };
  // 从每条边的两端出发（路径端点必在某条边的端点上）
  for (const e of roadEdges) {
    for (const v of edgeVertices(e)) dfs(v, 0);
  }
  return best;
}
