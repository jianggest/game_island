# 🏝 开拓岛（Catan-like）

卡坦岛风格的网页版回合制策略桌游：Three.js 2.5D 等轴视角 + Socket.IO 多人联机，服务端权威架构。

## 快速开始

```bash
npm install
npm start          # http://localhost:3000
```

开两个浏览器窗口（或局域网内多台设备访问本机 3000 端口），一人创建房间，其余人凭 4 位房间码加入，房主点击开始。

```bash
npm run dev        # 开发模式（文件变更自动重启）
npm test           # 规则引擎单元测试
node server/test/smoke.e2e.js   # 双人联机冒烟测试（需先 npm start）
node server/test/bot.js <房间码> [昵称]   # 添加一个自动陪玩机器人
```

## 玩法

- **地图**：海岛模式（经典 19 格 + 9 港口）/ 陆地模式（37 格 + 内陆集市）
- **初始放置**：蛇形顺序各放 2 村庄 + 2 道路，第二座村庄获得相邻资源
- **回合**：掷骰 → 资源产出 → 交易（玩家 / 银行 4:1 / 港口 3:1、2:1）→ 建造 → 结束回合
- **掷出 7**：手牌 >7 弃一半，移动强盗并抢夺
- **发展卡**：骑士 / 胜利点 / 垄断 / 丰收 / 修路（每回合限用 1 张，当回合购买的下回合生效）
- **胜利**：率先 10 分（村庄 1 / 城市 2 / 最长道路 2 / 最大骑士团 2 / 胜利点卡）

操作：鼠标左键拖拽平移、滚轮缩放；选择建造类型后点击地图上的高亮位置放置。断线后座位保留，刷新页面自动重连；房主可设置 60/90/120 秒回合限时，超时由系统托管完成回合。

## 代码结构

```
client/
  index.html, style.css      # UI 骨架与样式（HUD 叠加在 Canvas 上）
  src/three/board.js         # Three.js 棋盘：地块/建筑/拾取/幽灵预览/动画
  src/ui/ui.js               # HUD、对话框（弃牌/交易/发展卡/结算）
  src/net/socket.js          # Socket.IO 封装与断线恢复
  src/main.js                # 入口：状态 → 渲染/模式同步
server/
  src/index.js               # Express 静态托管 + Socket.IO 事件路由
  src/rooms/roomManager.js   # 房间、座位、回合计时器
  src/game/engine.js         # 规则引擎（纯函数、可单测、视角脱敏）
  src/game/mapGenerator.js   # 海岛/陆地地图生成（6/8 不相邻约束）
  src/game/longestRoad.js    # 最长道路 DFS（含对手建筑阻断）
  test/                      # 单元测试 + 联机冒烟测试 + 陪玩机器人
shared/
  hex.js                     # 六边形 axial 坐标系：地块/顶点/边拓扑
  constants.js               # 资源、成本、牌堆等共享常量
```

技术要点：顶点统一规范化为某六边形的 N/S 顶点保证全图唯一 id；边 id 为两端顶点 id 排序拼接。所有规则判定、掷骰、资源分发在服务端完成，客户端只渲染与输入；发给每个玩家的状态对他人手牌做了脱敏。
