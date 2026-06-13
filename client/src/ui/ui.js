// HUD 与对话框：纯 DOM 操作，事件通过回调上抛给 main.js
import { RESOURCES, RESOURCE_NAMES, DEV_CARDS, COSTS, BUILD_NAMES } from '/shared/constants.js';

const RES_ICONS = { wood: '🌲', brick: '🧱', wool: '🐑', grain: '🌾', ore: '⛰' };
const $ = (id) => document.getElementById(id);

export const EXPECT_HINTS = {
  setupSettlement: '放置初始村庄',
  setupRoad: '放置初始道路（连接刚放的村庄）',
  roll: '请掷骰子',
  main: '建造 / 交易 / 出牌，或结束回合',
  discard: '等待弃牌…',
  robber: '移动强盗到一个地块',
  steal: '选择抢夺目标',
  freeRoad: '放置免费道路',
  ended: '游戏结束',
};

export function toast(msg, kind = 'error') {
  const t = $('toast');
  t.textContent = msg;
  t.className = kind === 'info' ? 'show info' : 'show';
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.className = ''; }, 2600);
}

export function switchScreen(name) {
  for (const s of ['lobby', 'room', 'game']) {
    $(`screen-${s}`).classList.toggle('hidden', s !== name);
  }
}

// ---- 房间等待室 ----
export function renderRoom(snap, isHost) {
  $('room-code').textContent = snap.code;
  const map = snap.settings.mapMode === 'land' ? '陆地模式' : '海岛模式';
  const timer = snap.settings.turnSeconds ? `${snap.settings.turnSeconds} 秒限时` : '不限时';
  $('room-settings').textContent = `${map} · ${snap.settings.maxPlayers} 人 · ${timer}（分享房间码邀请好友）`;
  const colors = ['#e74c3c', '#3498db', '#f39c12', '#9b59b6'];
  $('room-players').innerHTML = snap.players.map((p, i) => `
    <li>
      <span class="dot" style="background:${colors[i]}"></span>
      <span>${esc(p.name)}</span>
      <span class="tag">${p.isHost ? '👑 房主' : ''}${p.connected ? '' : ' · 离线'}</span>
    </li>`).join('');
  $('btn-start').classList.toggle('hidden', !isHost);
  $('room-wait-tip').classList.toggle('hidden', isHost);
  $('btn-start').disabled = snap.players.length < 2;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---- 游戏 HUD ----
export function renderHud(state, callbacks) {
  const me = state.players[state.you];
  const isMyTurn = state.you === state.current && state.phase !== 'ended';
  const cur = state.players[state.current];

  // 顶栏
  $('turn-indicator').innerHTML =
    `<span class="dot" style="background:${cur.color}"></span>${esc(cur.name)} 的回合${isMyTurn ? '（你）' : ''}`;
  $('phase-hint').textContent = isMyTurn
    ? EXPECT_HINTS[state.expect] || ''
    : (state.expect === 'discard' && state.pendingDiscards[state.you] ? '你需要弃牌！' : `等待 ${esc(cur.name)}…`);
  if (state.dice) {
    $('dice-display').classList.remove('hidden');
    const [a, b] = state.dice;
    if ($('die1').textContent !== String(a) || $('die2').textContent !== String(b)) {
      for (const [el, v] of [[$('die1'), a], [$('die2'), b]]) {
        el.textContent = v;
        el.classList.remove('rolling');
        void el.offsetWidth;
        el.classList.add('rolling');
      }
    }
  } else {
    $('dice-display').classList.add('hidden');
  }

  // 玩家面板
  $('players-panel').innerHTML = state.players.map((p, i) => `
    <div class="player-card ${i === state.current ? 'current' : ''}" style="border-left-color:${p.color}">
      <div class="name">${esc(p.name)}${i === state.you ? '（我）' : ''}
        ${p.connected === false ? '<span class="offline">离线</span>' : ''}</div>
      <div class="stats">
        <span class="vp">⭐ ${p.vp}</span>
        <span>🎴 ${p.handCount}</span>
        <span>🃏 ${p.devCardCount}</span>
        <span>⚔️ ${p.knightsPlayed}</span>
      </div>
      <div class="stats">
        ${state.longestRoad.owner === i ? '<span class="badge">🛤 最长道路</span>' : ''}
        ${state.largestArmy.owner === i ? '<span class="badge">⚔️ 最大骑士团</span>' : ''}
      </div>
    </div>`).join('');

  // 资源栏（带变动闪烁）
  const bar = $('resource-bar');
  const prev = bar._counts || {};
  bar.innerHTML = RESOURCES.map((r) => `
    <div class="res-chip" id="chip-${r}">
      <span class="icon">${RES_ICONS[r]}</span>
      <span class="count">${me.resources?.[r] ?? 0}</span>
      <span>${RESOURCE_NAMES[r]}</span>
    </div>`).join('');
  for (const r of RESOURCES) {
    const now = me.resources?.[r] ?? 0;
    if (prev[r] !== undefined && prev[r] !== now) $(`chip-${r}`).classList.add('flash');
  }
  bar._counts = Object.fromEntries(RESOURCES.map((r) => [r, me.resources?.[r] ?? 0]));

  // 操作按钮
  const inMain = isMyTurn && state.expect === 'main';
  const afford = (cost) => RESOURCES.every((r) => (me.resources?.[r] ?? 0) >= (cost[r] || 0));
  $('btn-roll').disabled = !(isMyTurn && state.expect === 'roll');
  $('btn-build-road').disabled = !(inMain && afford(COSTS.road) && (state.legal?.roads?.length));
  $('btn-build-settlement').disabled = !(inMain && afford(COSTS.settlement) && (state.legal?.settlements?.length));
  $('btn-build-city').disabled = !(inMain && afford(COSTS.city) && (state.legal?.cities?.length));
  $('btn-buy-dev').disabled = !(inMain && afford(COSTS.devCard) && state.devDeckCount > 0);
  $('btn-trade').disabled = !inMain;
  $('btn-end-turn').disabled = !inMain;
  $('btn-skip-roads').classList.toggle('hidden', !(isMyTurn && state.expect === 'freeRoad'));

  // 日志
  const list = $('log-list');
  list.innerHTML = state.log.slice(-80).map((l) => `<div class="entry">${esc(l)}</div>`).join('');
  list.scrollTop = list.scrollHeight;

  // 被动弹窗：弃牌 / 交易响应 / 抢夺 / 结算
  if (state.expect === 'discard' && state.pendingDiscards[state.you]) {
    showDiscardDialog(state, callbacks.onDiscard);
  } else if (currentDialog === 'discard') {
    closeDialog();
  }
  renderTradeBanner(state, callbacks);
  if (state.expect === 'steal' && state.you === state.current) {
    showStealDialog(state, callbacks.onSteal);
  }
  if (state.phase === 'ended' && currentDialog !== 'gameover') {
    showGameOver(state, callbacks.onExit);
  }
}

// ---- 计时器显示 ----
export function renderTimer(endsAt) {
  const el = $('timer-display');
  if (!endsAt) { el.classList.add('hidden'); return; }
  const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  el.textContent = `⏱ ${left}s`;
  el.classList.remove('hidden');
}

// ---- 对话框框架 ----
let currentDialog = null;

export function closeDialog() {
  $('dialog-overlay').classList.add('hidden');
  currentDialog = null;
}

function openDialog(name, html) {
  currentDialog = name;
  $('dialog-box').innerHTML = html;
  $('dialog-overlay').classList.remove('hidden');
}

// 资源步进器组件
function stepperHtml(idPrefix, limits) {
  const rows = RESOURCES.map((r) => `
    <div class="stepper-row">
      <span class="label">${RES_ICONS[r]} ${RESOURCE_NAMES[r]}</span>
      <button data-step="-1" data-res="${r}">−</button>
      <span class="val" id="${idPrefix}-${r}">0</span>
      <button data-step="1" data-res="${r}">＋</button>
      ${limits ? `<span class="have">持有 ${limits[r] ?? 0}</span>` : ''}
    </div>`).join('');
  return `<div class="stepper-group" id="${idPrefix}-stepper">${rows}</div>`;
}

function bindStepper(box, idPrefix, limits, onChange) {
  const vals = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  const group = box.querySelector(`#${idPrefix}-stepper`);
  group.querySelectorAll(`button[data-step]`).forEach((btn) => {
    btn.addEventListener('click', () => {
      const r = btn.dataset.res;
      const next = vals[r] + Number(btn.dataset.step);
      if (next < 0) return;
      if (limits && next > (limits[r] ?? 0)) return;
      vals[r] = next;
      box.querySelector(`#${idPrefix}-${r}`).textContent = next;
      onChange(vals);
    });
  });
  return vals;
}

// ---- 弃牌 ----
function showDiscardDialog(state, onDiscard) {
  if (currentDialog === 'discard') return;
  const owe = state.pendingDiscards[state.you];
  const me = state.players[state.you];
  openDialog('discard', `
    <h3>掷出 7！需要弃掉 ${owe} 张资源</h3>
    <p class="dialog-desc">手牌超过 7 张，必须弃掉一半。</p>
    ${stepperHtml('disc', me.resources)}
    <div class="dialog-actions">
      <button class="confirm" id="disc-ok" disabled>弃牌（已选 0/${owe}）</button>
    </div>`);
  const box = $('dialog-box');
  const okBtn = box.querySelector('#disc-ok');
  const vals = bindStepper(box, 'disc', me.resources, (v) => {
    const n = RESOURCES.reduce((s, r) => s + v[r], 0);
    okBtn.textContent = `弃牌（已选 ${n}/${owe}）`;
    okBtn.disabled = n !== owe;
  });
  okBtn.addEventListener('click', () => { closeDialog(); onDiscard(vals); });
}

// ---- 抢夺目标 ----
function showStealDialog(state, onSteal) {
  if (currentDialog === 'steal') return;
  openDialog('steal', `
    <h3>选择抢夺目标</h3>
    <div class="pick-grid">
      ${state.robberVictims.map((i) => `
        <button data-idx="${i}">${esc(state.players[i].name)}（${state.players[i].handCount} 张手牌）</button>`).join('')}
    </div>`);
  $('dialog-box').querySelectorAll('button[data-idx]').forEach((b) => {
    b.addEventListener('click', () => { closeDialog(); onSteal(Number(b.dataset.idx)); });
  });
}

// ---- 交易中心 ----
export function showTradeDialog(state, { onBankTrade, onOffer }) {
  const me = state.players[state.you];
  openDialog('trade', `
    <h3>🔄 交易</h3>
    <p class="dialog-desc">与银行兑换（你的兑换率：${RESOURCES.map((r) => `${RESOURCE_NAMES[r]} ${state.tradeRates[r]}:1`).join('，')}）</p>
    <div class="stepper-row"><span class="label">给出</span>
      <select id="bank-give">${RESOURCES.map((r) => `<option value="${r}">${RESOURCE_NAMES[r]}（${state.tradeRates[r]}:1，持有 ${me.resources[r]}）</option>`).join('')}</select>
    </div>
    <div class="stepper-row"><span class="label">换取</span>
      <select id="bank-take">${RESOURCES.map((r) => `<option value="${r}">${RESOURCE_NAMES[r]}</option>`).join('')}</select>
    </div>
    <div class="dialog-actions"><button class="confirm" id="bank-ok">银行兑换</button></div>
    <hr style="border-color: rgba(255,255,255,0.1); margin: 16px 0" />
    <h3>向其他玩家报价</h3>
    <p class="dialog-desc">我给出：</p>
    ${stepperHtml('tg', me.resources)}
    <p class="dialog-desc">我想要：</p>
    ${stepperHtml('tw', null)}
    <div class="dialog-actions">
      <button class="confirm" id="offer-ok">发起报价</button>
      <button class="cancel" id="trade-close">关闭</button>
    </div>`);
  const box = $('dialog-box');
  const give = bindStepper(box, 'tg', me.resources, () => {});
  const want = bindStepper(box, 'tw', null, () => {});
  box.querySelector('#bank-ok').addEventListener('click', () => {
    closeDialog();
    onBankTrade(box.querySelector('#bank-give').value, box.querySelector('#bank-take').value);
  });
  box.querySelector('#offer-ok').addEventListener('click', () => { closeDialog(); onOffer(give, want); });
  box.querySelector('#trade-close').addEventListener('click', closeDialog);
}

// ---- 进行中的交易横幅 ----
function renderTradeBanner(state, callbacks) {
  document.querySelector('.trade-banner')?.remove();
  const t = state.trade;
  if (!t || state.phase === 'ended') return;
  const fmt = (o) => RESOURCES.filter((r) => o[r] > 0).map((r) => `${RES_ICONS[r]}×${o[r]}`).join(' ') || '无';
  const div = document.createElement('div');
  div.className = 'trade-banner';
  const from = state.players[t.from];
  if (t.from === state.you) {
    const acceptors = Object.entries(t.responses).filter(([, v]) => v === 'accept').map(([k]) => Number(k));
    div.innerHTML = `
      <div>你的报价：给出 ${fmt(t.give)} ⇄ 换取 ${fmt(t.get)}</div>
      <div class="actions">
        ${acceptors.map((i) => `<button style="background:var(--ok);color:#fff" data-with="${i}">与 ${esc(state.players[i].name)} 成交</button>`).join('')}
        <button style="background:rgba(255,255,255,0.15);color:#fff" data-cancel>撤回报价</button>
      </div>`;
    div.querySelectorAll('button[data-with]').forEach((b) =>
      b.addEventListener('click', () => callbacks.onFinalizeTrade(Number(b.dataset.with))));
    div.querySelector('[data-cancel]').addEventListener('click', () => callbacks.onCancelTrade());
  } else {
    const mine = t.responses[state.you];
    div.innerHTML = `
      <div>${esc(from.name)} 的报价：给出 ${fmt(t.give)} ⇄ 想要 ${fmt(t.get)}</div>
      <div class="actions">
        ${mine ? `<span>已${mine === 'accept' ? '接受 ✅' : '拒绝 ❌'}，等待对方决定…</span>` : `
          <button style="background:var(--ok);color:#fff" data-acc="1">接受</button>
          <button style="background:var(--danger);color:#fff" data-acc="0">拒绝</button>`}
      </div>`;
    div.querySelectorAll('button[data-acc]').forEach((b) =>
      b.addEventListener('click', () => callbacks.onRespondTrade(b.dataset.acc === '1')));
  }
  $('screen-game').appendChild(div);
}

// ---- 发展卡 ----
export function showDevCardsDialog(state, onPlay) {
  const me = state.players[state.you];
  const canPlay = state.you === state.current && state.expect === 'main' && !state.devPlayedThisTurn;
  const rows = Object.keys(DEV_CARDS).map((card) => {
    const owned = me.devCards[card];
    const fresh = me.newDevCards[card];
    if (!owned && !fresh) return '';
    const playable = canPlay && owned > 0 && card !== 'victory';
    return `
      <div class="dev-card-row">
        <span>${DEV_CARDS[card]} ×${owned + fresh}${fresh ? `（${fresh} 张本回合新购）` : ''}</span>
        <button data-card="${card}" ${playable ? '' : 'disabled'}>使用</button>
      </div>`;
  }).join('');
  openDialog('dev', `
    <h3>📜 我的发展卡</h3>
    ${rows || '<p class="dialog-desc">还没有发展卡。花费 🐑+🌾+⛰ 可购买。</p>'}
    <p class="dialog-desc">每回合限用 1 张；当回合购买的卡需下回合生效；胜利点卡自动计分。</p>
    <div class="dialog-actions"><button class="cancel" id="dev-close">关闭</button></div>`);
  const box = $('dialog-box');
  box.querySelector('#dev-close').addEventListener('click', closeDialog);
  box.querySelectorAll('button[data-card]').forEach((b) => {
    b.addEventListener('click', () => { closeDialog(); playDevCardFlow(b.dataset.card, onPlay); });
  });
}

// 垄断/丰收需要先选资源
function playDevCardFlow(card, onPlay) {
  if (card === 'monopoly') {
    pickResources('垄断：选择要收走的资源', 1, (picks) => onPlay(card, { resource: picks[0] }));
  } else if (card === 'plenty') {
    pickResources('丰收：从银行选 2 张资源（可重复）', 2, (picks) => onPlay(card, { first: picks[0], second: picks[1] }));
  } else {
    onPlay(card, {});
  }
}

function pickResources(title, count, done) {
  const picks = [];
  openDialog('pick', `
    <h3>${title}</h3>
    <div class="pick-grid">
      ${RESOURCES.map((r) => `<button data-res="${r}">${RES_ICONS[r]} ${RESOURCE_NAMES[r]}</button>`).join('')}
    </div>
    <p class="dialog-desc" id="pick-status">已选 0/${count}</p>
    <div class="dialog-actions"><button class="cancel" id="pick-cancel">取消</button></div>`);
  const box = $('dialog-box');
  box.querySelector('#pick-cancel').addEventListener('click', closeDialog);
  box.querySelectorAll('button[data-res]').forEach((b) => {
    b.addEventListener('click', () => {
      picks.push(b.dataset.res);
      box.querySelector('#pick-status').textContent = `已选 ${picks.length}/${count}`;
      if (picks.length >= count) { closeDialog(); done(picks); }
    });
  });
}

// ---- 结算 ----
function showGameOver(state, onExit) {
  const ranked = state.players
    .map((p, i) => ({ ...p, idx: i }))
    .sort((a, b) => b.vp - a.vp);
  openDialog('gameover', `
    <div class="gameover-card">
      <div class="trophy">🏆</div>
      <h3>${esc(state.players[state.winner].name)} 获得胜利！</h3>
      <table>
        <tr><th>玩家</th><th>分数</th><th>村庄</th><th>城市</th><th>骑士</th></tr>
        ${ranked.map((p) => `
          <tr>
            <td style="color:${p.color}">${esc(p.name)}</td>
            <td>${p.vp}</td><td>${p.settlements.length}</td>
            <td>${p.cities.length}</td><td>${p.knightsPlayed}</td>
          </tr>`).join('')}
      </table>
      <div class="dialog-actions"><button class="confirm" id="go-exit">返回大厅</button></div>
    </div>`);
  $('dialog-box').querySelector('#go-exit').addEventListener('click', () => { closeDialog(); onExit(); });
}

// ---- 退出确认 ----
export function showExitConfirm(onExit) {
  openDialog('exit', `
    <h3>🚪 退出对局？</h3>
    <p class="dialog-desc">你将离开当前游戏返回大厅。座位会保留一段时间，可凭房间码重新加入继续游戏。</p>
    <div class="dialog-actions">
      <button class="confirm" id="exit-yes">确认退出</button>
      <button class="cancel" id="exit-no">取消</button>
    </div>`);
  const box = $('dialog-box');
  box.querySelector('#exit-yes').addEventListener('click', () => { closeDialog(); onExit(); });
  box.querySelector('#exit-no').addEventListener('click', closeDialog);
}

export function buildHint(kind) {
  const cost = COSTS[kind];
  return `${BUILD_NAMES[kind]}：${Object.entries(cost).map(([r, n]) => `${RES_ICONS[r]}×${n}`).join(' ')}`;
}

// ---- 建造/购买花费提示（鼠标悬停或手指触碰显示所需资源）----
function costTooltipHtml(kind) {
  const cost = COSTS[kind];
  const items = Object.entries(cost)
    .map(([r, n]) => `<span class="ct-item">${RES_ICONS[r]} ${RESOURCE_NAMES[r]} ×${n}</span>`).join('');
  return `<div class="ct-title">${BUILD_NAMES[kind]} 需要</div><div class="ct-items">${items}</div>`;
}

export function initCostTooltips() {
  const tip = $('cost-tooltip');
  let hideTimer = null;
  const show = (wrap) => {
    clearTimeout(hideTimer);
    tip.innerHTML = costTooltipHtml(wrap.dataset.cost);
    tip.classList.add('show');
    const r = wrap.getBoundingClientRect();
    tip.style.left = `${r.left + r.width / 2}px`;
    tip.style.bottom = `${window.innerHeight - r.top + 8}px`;
  };
  const hide = () => tip.classList.remove('show');
  document.querySelectorAll('.cost-hint').forEach((wrap) => {
    // pointerover 会从子按钮冒泡上来，禁用按钮时事件穿透到 wrap，故启用/禁用都能触发
    wrap.addEventListener('pointerover', () => show(wrap));
    wrap.addEventListener('pointerleave', hide);
    // 触摸：按下即显示，稍后自动隐藏（点击仍照常进入建造模式）
    wrap.addEventListener('pointerdown', () => {
      show(wrap);
      hideTimer = setTimeout(hide, 2000);
    });
  });
}
