// Three.js 棋盘视图：2.5D 等轴视角、六棱柱地块、low-poly 装饰、拾取与幽灵预览
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  hexCenter, vertexPosition, edgeMidpoint, edgeRotation, parseHexId,
} from '/shared/hex.js';
import { RESOURCE_NAMES } from '/shared/constants.js';

const HEX = 1; // 六边形尺寸（顶点到中心）

const TERRAIN_STYLE = {
  forest:    { color: 0x2f7d3b, height: 0.34 },
  pasture:   { color: 0x8fd05f, height: 0.28 },
  fields:    { color: 0xd9c14f, height: 0.27 },
  hills:     { color: 0xc4683a, height: 0.32 },
  mountains: { color: 0x8d8d96, height: 0.42 },
  desert:    { color: 0xdec98d, height: 0.24 },
  market:    { color: 0xc9a36a, height: 0.30 },
  sea:       { color: 0x2563a8, height: 0.10 },
};

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05, ...opts });
}

// 数字标记纹理：数字 + 概率点，6/8 红色。带阴影+描边，悬浮显示时在任何背景上都清晰。
function tokenTexture(num) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const hot = num === 6 || num === 8;
  // 圆盘投影阴影
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
  ctx.fillStyle = '#f3ead2';
  ctx.beginPath(); ctx.arc(64, 64, 58, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // 描边圆环
  ctx.lineWidth = 4;
  ctx.strokeStyle = hot ? '#c0392b' : '#8a7f5e';
  ctx.beginPath(); ctx.arc(64, 64, 58, 0, Math.PI * 2); ctx.stroke();
  // 数字
  ctx.fillStyle = hot ? '#c0392b' : '#2c2c2c';
  ctx.font = `bold ${hot ? 60 : 52}px sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(num), 64, 54);
  // 概率点
  const pips = 6 - Math.abs(7 - num);
  for (let i = 0; i < pips; i++) {
    ctx.beginPath();
    ctx.arc(64 + (i - (pips - 1) / 2) * 13, 98, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 文字标签 Sprite（港口/集市）
function labelSprite(text, bg = '#1d3050') {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 96;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect(4, 4, 248, 88, 22); ctx.fill();
  ctx.strokeStyle = '#f0b35c'; ctx.lineWidth = 5; ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 44px sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 50);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  sp.scale.set(1.15, 0.43, 1);
  return sp;
}

// ---- low-poly 地块装饰 ----
function decorations(terrain) {
  const g = new THREE.Group();
  const add = (mesh, x, z, y = 0) => { mesh.position.set(x, y, z); mesh.castShadow = true; g.add(mesh); };
  switch (terrain) {
    case 'forest': {
      for (const [x, z] of [[-0.34, -0.1], [0.28, -0.3], [0.05, 0.34]]) {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.14), mat(0x6b4a2c));
        add(trunk, x, z, 0.07);
        const crown = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 6), mat(0x1f5c2c));
        add(crown, x, z, 0.3);
      }
      break;
    }
    case 'mountains': {
      add(new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.5, 5), mat(0x6f6f78, { flatShading: true })), -0.12, 0.05, 0.25);
      add(new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.32, 5), mat(0x9a9aa4, { flatShading: true })), 0.3, -0.18, 0.16);
      break;
    }
    case 'hills': {
      for (const [x, z, ry] of [[-0.2, 0.1, 0.3], [0.18, -0.15, -0.2], [0.05, 0.32, 0.8]]) {
        const brick = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.13), mat(0x9e4a26));
        brick.rotation.y = ry;
        add(brick, x, z, 0.05);
      }
      break;
    }
    case 'fields': {
      for (const [x, z] of [[-0.25, -0.15], [0.1, 0.1], [0.32, -0.28], [-0.05, 0.36]]) {
        const sheaf = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 5), mat(0xe8d35a));
        add(sheaf, x, z, 0.1);
      }
      break;
    }
    case 'pasture': {
      for (const [x, z] of [[-0.22, 0.08], [0.25, -0.2]]) {
        const body = new THREE.Mesh(new THREE.SphereGeometry(0.1, 7, 6), mat(0xf2f2ee));
        add(body, x, z, 0.09);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 5), mat(0x3b3b3b));
        add(head, x + 0.09, z, 0.12);
      }
      break;
    }
    case 'market': {
      const stall = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.26), mat(0x8a5a33));
      add(stall, 0, 0, 0.08);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.18, 4), mat(0xc0392b));
      roof.rotation.y = Math.PI / 4;
      add(roof, 0, 0, 0.24);
      break;
    }
  }
  return g;
}

// ---- 建筑模型 ----
function settlementMesh(color) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.2), mat(color));
  base.position.y = 0.08;
  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.16, 4), mat(color, { roughness: 0.6 }));
  roof.position.y = 0.24; roof.rotation.y = Math.PI / 4;
  base.castShadow = roof.castShadow = true;
  g.add(base, roof);
  return g;
}

function cityMesh(color) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.26), mat(color));
  base.position.y = 0.09;
  const tower = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 0.16), mat(color));
  tower.position.set(-0.08, 0.17, 0);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.16, 4), mat(0xffe08a, { roughness: 0.5 }));
  roof.position.set(-0.08, 0.42, 0); roof.rotation.y = Math.PI / 4;
  base.castShadow = tower.castShadow = roof.castShadow = true;
  g.add(base, tower, roof);
  return g;
}

function roadMesh(color) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.1, 0.13), mat(color));
  m.castShadow = true;
  return m;
}

function robberMesh() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.4, 8), mat(0x2b2b33));
  body.position.y = 0.2;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 7), mat(0x2b2b33));
  head.position.y = 0.44;
  body.castShadow = head.castShadow = true;
  g.add(body, head);
  return g;
}

export class BoardView {
  /**
   * @param {HTMLElement} container
   * @param {{onPickVertex, onPickEdge, onPickTile}} callbacks
   */
  constructor(container, callbacks) {
    this.callbacks = callbacks;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x14283c);
    this.scene.fog = new THREE.Fog(0x14283c, 28, 60);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    this.cameraTargetY = 0;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // 2.5D 等轴视角：固定俯角，仅平移 + 缩放
    // 默认视角整体向南（屏幕下方）平移一点，使棋盘上移、底部地块的数字标记不被资源栏遮挡
    const VIEW_SHIFT_Z = 2.0;
    this.camera.position.set(0, 11, 9.5 + VIEW_SHIFT_Z);
    this.camera.lookAt(0, 0, VIEW_SHIFT_Z);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0, VIEW_SHIFT_Z);
    this.controls.enableRotate = false;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 26;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };

    // 光照：方向光（投影）+ 半球光
    const sun = new THREE.DirectionalLight(0xfff3df, 2.1);
    sun.position.set(8, 14, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -12; sc.right = sc.top = 12;
    this.scene.add(sun);
    this.scene.add(new THREE.HemisphereLight(0xbdd7ff, 0x3c5a40, 0.9));

    // 分组
    this.tileGroup = new THREE.Group();
    this.pieceGroup = new THREE.Group();   // 建筑/道路
    this.pickGroup = new THREE.Group();    // 拾取目标
    this.scene.add(this.tileGroup, this.pieceGroup, this.pickGroup);

    this.tileMeshes = new Map();  // tileId -> mesh
    this.pieceCache = new Map();  // key -> mesh（增量更新）
    this.robber = robberMesh();
    this.robberTween = null;
    this.scene.add(this.robber);
    this.robber.visible = false;

    this.mode = null;             // { kind: 'vertex'|'edge'|'tile', spots:Set, ghost }
    this.hovered = null;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this._bindEvents(container);
    this._resize(container);
    window.addEventListener('resize', () => this._resize(container));

    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this._tick());
  }

  _resize(container) {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _bindEvents(container) {
    const el = this.renderer.domElement;
    let downPos = null;
    el.addEventListener('pointerdown', (e) => {
      downPos = [e.clientX, e.clientY];
      this._setPointer(e); // 触摸时按下即定位，无需先经过 move
    });
    el.addEventListener('pointerup', (e) => {
      if (!downPos) return;
      const moved = Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]);
      downPos = null;
      // 触摸点击的手指抖动比鼠标大，放宽“点击 vs 拖拽”的判定阈值
      const tol = e.pointerType === 'touch' ? 12 : 6;
      if (moved < tol) { this._setPointer(e); this._onClick(e); }
    });
    el.addEventListener('pointermove', (e) => this._setPointer(e));
  }

  _setPointer(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
  }

  // 世界坐标 → 画布内屏幕像素坐标
  _worldToScreen(v) {
    const p = v.clone().project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: (p.x * 0.5 + 0.5) * rect.width + rect.left,
      y: (-p.y * 0.5 + 0.5) * rect.height + rect.top,
    };
  }

  // 拾取容错：射线没有直接命中时，选取屏幕上离点击点最近的合法目标（手机点按友好）
  _nearestTarget(clientX, clientY) {
    const targets = this._pickTargets();
    if (!targets.length) return null;
    // 阈值随屏幕尺寸自适应，至少 48px（约一根手指的可触面积）
    const rect = this.renderer.domElement.getBoundingClientRect();
    const maxPx = Math.max(48, Math.min(rect.width, rect.height) * 0.09);
    const world = new THREE.Vector3();
    let best = null; let bestD = Infinity;
    for (const o of targets) {
      o.getWorldPosition(world);
      const s = this._worldToScreen(world);
      const d = Math.hypot(s.x - clientX, s.y - clientY);
      if (d < bestD) { bestD = d; best = o; }
    }
    return bestD <= maxPx ? best : null;
  }

  _pickTargets() {
    if (!this.mode) return [];
    if (this.mode.kind === 'tile') {
      return [...this.tileMeshes.values()].filter((m) => this.mode.spots.has(m.userData.tileId));
    }
    return this.pickGroup.children;
  }

  _raycast() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this._pickTargets(), false);
    return hits[0]?.object || null;
  }

  _onClick(e) {
    if (!this.mode) return;
    let hit = this._raycast();
    if (!hit && e) hit = this._nearestTarget(e.clientX, e.clientY);
    if (!hit) return;
    const { kind } = this.mode;
    if (kind === 'vertex') this.callbacks.onPickVertex?.(hit.userData.vid);
    else if (kind === 'edge') this.callbacks.onPickEdge?.(hit.userData.eid);
    else if (kind === 'tile') this.callbacks.onPickTile?.(hit.userData.tileId);
  }

  // ---- 静态棋盘 ----
  setBoard(board) {
    this.tileGroup.clear();
    this.tileMeshes.clear();
    const all = [...board.tiles, ...(board.seaTiles || [])];
    for (const tile of all) {
      const style = TERRAIN_STYLE[tile.terrain];
      const geo = new THREE.CylinderGeometry(HEX * 0.985, HEX, style.height, 6);
      const m = new THREE.Mesh(geo, mat(style.color, tile.terrain === 'sea'
        ? { transparent: true, opacity: 0.92, roughness: 0.4 } : {}));
      const c = hexCenter(tile.q, tile.r, HEX);
      m.position.set(c.x, style.height / 2 - (tile.terrain === 'sea' ? 0.1 : 0), c.z);
      m.receiveShadow = true;
      m.castShadow = tile.terrain !== 'sea';
      m.userData.tileId = tile.id;
      m.userData.terrain = tile.terrain;
      this.tileGroup.add(m);
      this.tileMeshes.set(tile.id, m);

      if (tile.terrain !== 'sea') {
        const deco = decorations(tile.terrain);
        deco.position.set(c.x, style.height - (tile.terrain === 'sea' ? 0.1 : 0), c.z);
        this.tileGroup.add(deco);
      }
      if (tile.number) {
        // 悬浮在地块上方、始终面向相机的数字牌；depthTest 关闭，永不被资源装饰遮挡。
        const tok = new THREE.Sprite(new THREE.SpriteMaterial({
          map: tokenTexture(tile.number),
          depthTest: false,
          depthWrite: false,
        }));
        tok.scale.set(0.62, 0.62, 1);
        // 贴近地块表面 → 投影正好落在格子正中央；depthTest 已关，不必抬高避遮挡。
        tok.position.set(c.x, style.height + 0.12, c.z);
        tok.renderOrder = 10;
        this.tileGroup.add(tok);
      }
    }

    // 港口 / 集市标签
    for (const port of board.ports) {
      const label = port.type === 'any' ? '3:1' : `2:1 ${RESOURCE_NAMES[port.type]}`;
      const sp = labelSprite(label);
      if (port.edge) {
        const mid = edgeMidpoint(port.edge, HEX);
        // 标签向海侧外移
        const len = Math.hypot(mid.x, mid.z) || 1;
        sp.position.set(mid.x * (1 + 0.55 / len), 0.85, mid.z * (1 + 0.55 / len));
        // 栈桥
        const plank = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 0.18), mat(0x8a6b42));
        plank.position.set(mid.x * (1 + 0.25 / len), 0.16, mid.z * (1 + 0.25 / len));
        plank.rotation.y = Math.atan2(mid.x, mid.z) + Math.PI / 2;
        this.tileGroup.add(plank);
      } else if (port.tile) {
        const { q, r } = parseHexId(port.tile);
        const c = hexCenter(q, r, HEX);
        sp.position.set(c.x, 1.05, c.z);
      }
      this.tileGroup.add(sp);
    }

    // 大水面 / 地面
    const groundColor = board.mode === 'island' ? 0x1c4a80 : 0x4a6b3e;
    const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 48), mat(groundColor, { roughness: 0.6 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.12;
    ground.receiveShadow = true;
    this.tileGroup.add(ground);
  }

  // ---- 动态棋子（增量同步）----
  update(state) {
    const want = new Map(); // key -> {build}
    state.players.forEach((p, i) => {
      for (const v of p.settlements) want.set(`s:${v}`, { type: 'settlement', color: p.color, vid: v });
      for (const v of p.cities) want.set(`c:${v}`, { type: 'city', color: p.color, vid: v });
      for (const e of p.roads) want.set(`r:${e}`, { type: 'road', color: p.color, eid: e });
    });
    // 移除多余（如村庄升级城市后）
    for (const [key, mesh] of this.pieceCache) {
      if (!want.has(key)) {
        this.pieceGroup.remove(mesh);
        this.pieceCache.delete(key);
      }
    }
    // 新增
    for (const [key, spec] of want) {
      if (this.pieceCache.has(key)) continue;
      let mesh;
      const color = new THREE.Color(spec.color);
      if (spec.type === 'road') {
        mesh = roadMesh(color);
        const mid = edgeMidpoint(spec.eid, HEX);
        mesh.position.set(mid.x, this._groundY(mid) + 0.05, mid.z);
        mesh.rotation.y = edgeRotation(spec.eid, HEX);
      } else {
        mesh = spec.type === 'city' ? cityMesh(color) : settlementMesh(color);
        const pos = vertexPosition(spec.vid, HEX);
        mesh.position.set(pos.x, this._groundY(pos), pos.z);
      }
      // 出场动画：从上方落下
      mesh.position.y += 1.2;
      mesh.userData.dropTo = mesh.position.y - 1.2;
      this.pieceGroup.add(mesh);
      this.pieceCache.set(key, mesh);
    }

    // 强盗
    const robberTile = state.board.robberTile;
    if (robberTile) {
      const { q, r } = parseHexId(robberTile);
      const c = hexCenter(q, r, HEX);
      const style = TERRAIN_STYLE[state.board.tiles.find((t) => t.id === robberTile).terrain];
      const target = new THREE.Vector3(c.x - 0.35, style.height, c.z - 0.3);
      if (!this.robber.visible) {
        this.robber.position.copy(target);
        this.robber.visible = true;
      } else if (!this.robber.position.equals(target)) {
        this.robberTween = { from: this.robber.position.clone(), to: target, t: 0 };
      }
    }
  }

  // 估算某点所在地块顶面高度（取最近的陆地 tile，海岸顶点不能取到海洋）
  _groundY(pos) {
    let best = 0.3; let bestD = Infinity;
    for (const m of this.tileMeshes.values()) {
      if (m.userData.terrain === 'sea') continue;
      const d = (m.position.x - pos.x) ** 2 + (m.position.z - pos.z) ** 2;
      if (d < bestD) { bestD = d; best = m.position.y * 2; }
    }
    return best;
  }

  // ---- 放置模式与高亮 ----
  /** kind: 'vertex'|'edge'|'tile'|null; spots: id 数组; ghost: 'settlement'|'city'|'road'|'robber'; color */
  setMode(kind, spots = [], ghost = null, color = '#ffffff') {
    this.pickGroup.clear();
    if (this.mode?.ghostMesh) this.scene.remove(this.mode.ghostMesh);
    this.hovered = null;
    if (!kind) { this.mode = null; return; }
    this.mode = { kind, spots: new Set(spots), ghost, color };

    const hintMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.35, depthTest: false,
    });
    if (kind === 'vertex') {
      for (const vid of spots) {
        const s = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), hintMat);
        const pos = vertexPosition(vid, HEX);
        s.position.set(pos.x, this._groundY(pos) + 0.12, pos.z);
        s.userData.vid = vid;
        this.pickGroup.add(s);
      }
    } else if (kind === 'edge') {
      for (const eid of spots) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.16, 0.3), hintMat);
        const mid = edgeMidpoint(eid, HEX);
        b.position.set(mid.x, this._groundY(mid) + 0.08, mid.z);
        b.rotation.y = edgeRotation(eid, HEX);
        b.userData.eid = eid;
        this.pickGroup.add(b);
      }
    } else if (kind === 'tile') {
      // 地块模式：直接对地块 mesh 拾取，加发光环提示
      for (const tid of spots) {
        const m = this.tileMeshes.get(tid);
        if (!m) continue;
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.72, 0.04, 8, 6),
          new THREE.MeshBasicMaterial({ color: 0xf0b35c, transparent: true, opacity: 0.8 }),
        );
        ring.rotation.x = Math.PI / 2;
        ring.rotation.z = Math.PI / 6;
        ring.position.set(m.position.x, m.position.y * 2 + 0.06, m.position.z);
        this.pickGroup.add(ring);
      }
    }

    // 幽灵预览
    if (ghost) {
      const c = new THREE.Color(color);
      let gm;
      if (ghost === 'road') gm = roadMesh(c);
      else if (ghost === 'city') gm = cityMesh(c);
      else if (ghost === 'robber') gm = robberMesh();
      else gm = settlementMesh(c);
      gm.traverse((o) => {
        if (o.isMesh) {
          o.material = o.material.clone();
          o.material.transparent = true;
          o.material.opacity = 0.55;
          o.castShadow = false;
        }
      });
      gm.visible = false;
      this.mode.ghostMesh = gm;
      this.scene.add(gm);
    }
  }

  _updateHover() {
    if (!this.mode) return;
    const hit = this._raycast();
    const ghost = this.mode.ghostMesh;
    this.renderer.domElement.style.cursor = hit ? 'pointer' : '';
    if (!ghost) return;
    if (!hit) { ghost.visible = false; return; }
    ghost.visible = true;
    if (this.mode.kind === 'vertex') {
      const pos = vertexPosition(hit.userData.vid, HEX);
      ghost.position.set(pos.x, this._groundY(pos), pos.z);
    } else if (this.mode.kind === 'edge') {
      const mid = edgeMidpoint(hit.userData.eid, HEX);
      ghost.position.set(mid.x, this._groundY(mid) + 0.05, mid.z);
      ghost.rotation.y = edgeRotation(hit.userData.eid, HEX);
    } else if (this.mode.kind === 'tile') {
      const m = hit;
      ghost.position.set(m.position.x - 0.35, m.position.y * 2, m.position.z - 0.3);
    }
  }

  _tick() {
    const dt = this.clock.getDelta();
    // 落子动画
    for (const mesh of this.pieceCache.values()) {
      if (mesh.userData.dropTo !== undefined) {
        mesh.position.y = Math.max(mesh.userData.dropTo, mesh.position.y - dt * 6);
        if (mesh.position.y <= mesh.userData.dropTo) delete mesh.userData.dropTo;
      }
    }
    // 强盗补间
    if (this.robberTween) {
      const tw = this.robberTween;
      tw.t = Math.min(1, tw.t + dt * 2.2);
      const k = tw.t * tw.t * (3 - 2 * tw.t); // smoothstep
      this.robber.position.lerpVectors(tw.from, tw.to, k);
      this.robber.position.y = THREE.MathUtils.lerp(tw.from.y, tw.to.y, k) + Math.sin(k * Math.PI) * 1.1;
      if (tw.t >= 1) this.robberTween = null;
    }
    // 拾取提示呼吸
    const pulse = 0.3 + Math.sin(performance.now() / 280) * 0.12;
    for (const o of this.pickGroup.children) {
      if (o.material?.transparent && o.geometry.type !== 'TorusGeometry') o.material.opacity = pulse;
    }
    this._updateHover();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
