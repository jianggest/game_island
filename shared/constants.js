// 前后端共享的游戏常量

export const RESOURCES = ['wood', 'brick', 'wool', 'grain', 'ore'];

export const RESOURCE_NAMES = {
  wood: '木材', brick: '砖块', wool: '羊毛', grain: '谷物', ore: '矿石',
};

export const TERRAIN_PRODUCE = {
  forest: 'wood', hills: 'brick', pasture: 'wool', fields: 'grain', mountains: 'ore',
  desert: null, sea: null, market: null,
};

export const TERRAIN_NAMES = {
  forest: '森林', hills: '丘陵', pasture: '牧场', fields: '麦田',
  mountains: '山地', desert: '沙漠', sea: '海洋', market: '集市',
};

export const COSTS = {
  road:       { wood: 1, brick: 1 },
  settlement: { wood: 1, brick: 1, wool: 1, grain: 1 },
  city:       { grain: 2, ore: 3 },
  devCard:    { wool: 1, grain: 1, ore: 1 },
};

export const BUILD_NAMES = { road: '道路', settlement: '村庄', city: '城市', devCard: '发展卡' };

export const PIECE_LIMITS = { road: 15, settlement: 5, city: 4 };

export const DEV_CARDS = {
  knight: '骑士', victory: '胜利点', monopoly: '垄断', plenty: '丰收', roadBuilding: '修路',
};

// 标准发展卡牌堆：14 骑士 / 5 胜利点 / 2 垄断 / 2 丰收 / 2 修路
export const DEV_DECK_COMPOSITION = {
  knight: 14, victory: 5, monopoly: 2, plenty: 2, roadBuilding: 2,
};

export const PLAYER_COLORS = ['#e74c3c', '#3498db', '#f39c12', '#9b59b6'];
export const PLAYER_COLOR_NAMES = ['红色', '蓝色', '橙色', '紫色'];

export const VICTORY_POINTS_TO_WIN = 10;
export const BANK_RESOURCE_COUNT = 19;
export const DISCARD_THRESHOLD = 7;

export const MAP_MODES = { island: '海岛模式', land: '陆地模式' };

// 港口/集市类型：'any' = 3:1 通用，其余为对应资源 2:1
export const PORT_TYPES = ['any', 'wood', 'brick', 'wool', 'grain', 'ore'];
