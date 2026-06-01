/**
 * 整点 · 前端
 */

const socket = io();
const $ = (s) => document.querySelector(s);

// ============================================================
// 持久身份
// ============================================================
let myPlayerId = (() => {
  let id = localStorage.getItem("playerId");
  if (!id) {
    id = "p_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    localStorage.setItem("playerId", id);
  }
  return id;
})();

// 本次会话加入的房间（用 sessionStorage：息屏/刷新能恢复，关标签页才清）
// sessionStorage 是每个标签页独立的，所以不会出现"朋友新开页面被拉进旧房间"的问题
let activeRoomCode = sessionStorage.getItem("activeRoom") || null;
let activeName = sessionStorage.getItem("activeName") || localStorage.getItem("nickname") || null;

function saveResumeState(code, name) {
  activeRoomCode = code;
  activeName = name;
  sessionStorage.setItem("activeRoom", code);
  if (name) {
    sessionStorage.setItem("activeName", name);
    localStorage.setItem("nickname", name);
  }
  localStorage.setItem("hintRoom", code);  // 仅用于大厅自动填表
}
function clearResumeState() {
  activeRoomCode = null;
  activeName = null;
  sessionStorage.removeItem("activeRoom");
  sessionStorage.removeItem("activeName");
  localStorage.removeItem("hintRoom");
}

// ============================================================
// 状态
// ============================================================
let myRoom = null;
let myCards = [];
let chatUnread = 0;
let lastHandNumber = 0;        // 用于检测换手 → 重置眯牌
let peekContainers = [];        // 当前手牌的眯牌容器

// ============================================================
// DOM
// ============================================================
const screenLobby = $("#screen-lobby");
const screenRoom = $("#screen-room");
const screenGame = $("#screen-game");

const inputName = $("#input-name");
const inputCode = $("#input-code");
const lobbyError = $("#lobby-error");

const roomCodeEl = $("#room-code");
const playerCountEl = $("#player-count");
const playerListEl = $("#player-list");
const btnStart = $("#btn-start");
const roomHint = $("#room-hint");
const configHostTag = $("#config-host-tag");
const configBuyin = $("#cfg-buyin");
const configSB = $("#cfg-sb");
const configBB = $("#cfg-bb");
const configError = $("#config-error");
const btnGameHoldem = $("#cfg-game-holdem");
const btnGameZjh = $("#cfg-game-zjh");
const cfgHoldemGrid = $("#cfg-holdem-grid");

const gameRoomCodeEl = $("#game-room-code");
const roundNumEl = $("#round-num");
const handInRoundEl = $("#hand-in-round");
const handsPerRoundEl = $("#hands-per-round");
const phaseBadge = $("#phase-badge");
const dealerFigure = $("#dealer-figure");
const roundEndSection = $("#round-end-section");
const roundEndNum = $("#round-end-num");
const roundEndTbody = $("#round-end-tbody");
const roundEndActions = $("#round-end-actions");
const roundEndWait = $("#round-end-wait");
const btnNextRound = $("#btn-next-round");
const btnFinishGame = $("#btn-finish-game");
const potAmountEl = $("#pot-amount");
const potChipsEl = $("#pot-chips");
const communityCardsEl = $("#community-cards");
const opponentSeatsEl = $("#opponent-seats");
const mySeatEl = $(".my-seat");
const mySeatNameEl = $("#my-seat-name");
const myHoleCardsEl = $("#my-hole-cards");
const myStackInline = $("#my-stack-inline");
const peekHint = $("#peek-hint");
const myTimerEl = $("#my-timer");
const myTimerNumEl = $("#my-timer-num");
const myTimerBarFill = $("#my-timer-bar-fill");
const winnerSection = $("#winner-section");
const winnerDetail = $("#winner-detail");
const actionControls = $("#action-controls");
const toCallInfo = $("#to-call-info");
const actionButtons = $("#action-buttons");
const raiseControls = $("#raise-controls");
const raiseAmountInput = $("#raise-amount");
const actionError = $("#action-error");
const waitingTurn = $("#waiting-turn");
const waitingName = $("#waiting-name");
const waitingTimerNum = $("#waiting-timer-num");
const gameEndSection = $("#game-end-section");
const gameWinnerText = $("#game-winner-text");
const btnRestart = $("#btn-restart");
const actionHistoryList = $("#action-history-list");

// Rebuy
const rebuySelfSection = $("#rebuy-self-section");
const rebuyAmountInput = $("#rebuy-amount");
const btnRebuyRequest = $("#btn-rebuy-request");
const rebuyPendingMsg = $("#rebuy-pending-msg");
const rebuyHostSection = $("#rebuy-host-section");
const rebuyRequestList = $("#rebuy-request-list");

// Leaderboard
const btnShowLeaderboard = $("#btn-show-leaderboard");
const leaderboardOverlay = $("#leaderboard-overlay");
const btnCloseLeaderboard = $("#btn-close-leaderboard");
const leaderboardTbody = $("#leaderboard-tbody");

// Chat
const chatPanel = $("#chat-panel");
const chatHandle = $("#chat-handle");
const chatUnreadEl = $("#chat-unread");
const chatMessagesEl = $("#chat-messages");
const chatInput = $("#chat-input");
const btnChatSend = $("#btn-chat-send");

// 表情包
const btnEmojiToggle = $("#btn-emoji-toggle");
const emojiPicker = $("#emoji-picker");
const emojiStream = $("#emoji-stream");

// BGM
const bgmControl = $("#bgm-control");
const bgmToggle = $("#bgm-toggle");
const bgmAudio = $("#bgm-audio");
const bgmStatus = $("#bgm-status");
const btnBgmPlay = $("#btn-bgm-play");
const btnBgmPause = $("#btn-bgm-pause");
const bgmVol = $("#bgm-vol");

inputName.value = localStorage.getItem("nickname") || "";

// ============================================================
// 卡牌渲染
// ============================================================
const SUIT_INFO = {
  h: { sym: "♥", color: "red" },
  d: { sym: "♦", color: "red" },
  c: { sym: "♣", color: "black" },
  s: { sym: "♠", color: "black" },
};
const RANK_TEXT = { 11: "J", 12: "Q", 13: "K", 14: "A" };
function rankText(r) { return RANK_TEXT[r] || String(r); }

// ============================================================
// 客户端牌型评估（与服务端 game.js 同算法的简化版）
// ============================================================
const HAND_NAMES = ["", "高牌", "一对", "两对", "三条", "顺子", "同花", "葫芦", "四条", "同花顺", "皇家同花顺"];

function evalFive(cards) {
  const sorted = [...cards].sort((a, b) => b.r - a.r);
  const ranks = sorted.map(c => c.r);
  const suits = sorted.map(c => c.s);
  const isFlush = suits.every(s => s === suits[0]);
  let isStraight = false, sHigh = 0;
  if (new Set(ranks).size === 5 && ranks[0] - ranks[4] === 4) { isStraight = true; sHigh = ranks[0]; }
  else if (ranks[0]===14 && ranks[1]===5 && ranks[2]===4 && ranks[3]===3 && ranks[4]===2) { isStraight = true; sHigh = 5; }
  if (isFlush && isStraight) return { rank: sHigh === 14 ? 10 : 9, score: [sHigh === 14 ? 10 : 9, sHigh] };
  const cnt = {};
  for (const r of ranks) cnt[r] = (cnt[r] || 0) + 1;
  const grouped = Object.entries(cnt).map(([r,n]) => [+r,n]).sort((a,b) => (b[1]-a[1]) || (b[0]-a[0]));
  const cv = grouped.map(g => g[1]);
  if (cv[0]===4) return { rank: 8, score: [8, grouped[0][0]] };
  if (cv[0]===3 && cv[1]===2) return { rank: 7, score: [7, grouped[0][0], grouped[1][0]] };
  if (isFlush) return { rank: 6, score: [6, ...ranks] };
  if (isStraight) return { rank: 5, score: [5, sHigh] };
  if (cv[0]===3) return { rank: 4, score: [4, grouped[0][0]] };
  if (cv[0]===2 && cv[1]===2) return { rank: 3, score: [3, grouped[0][0], grouped[1][0]] };
  if (cv[0]===2) return { rank: 2, score: [2, grouped[0][0]] };
  return { rank: 1, score: [1, ...ranks] };
}

function evalBest(cards) {
  if (cards.length < 5) return null;
  const n = cards.length;
  let best = null;
  for (let mask = 0; mask < (1 << n); mask++) {
    let bits = 0, m = mask;
    while (m) { bits += m & 1; m >>= 1; }
    if (bits !== 5) continue;
    const five = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) five.push(cards[i]);
    const res = evalFive(five);
    if (!best || res.score[0] > best.score[0] ||
        (res.score[0] === best.score[0] && JSON.stringify(res.score) > JSON.stringify(best.score))) {
      best = res;
    }
  }
  return best;
}

function describeMyHand() {
  if (!myCards || myCards.length < 2) return "—";
  const community = myRoom?.game?.community || [];
  const all = [...myCards, ...community];
  if (all.length < 5) {
    // 翻前：评估起手牌
    const [a, b] = myCards;
    if (a.r === b.r) return `口袋对子 ${rankText(a.r)}${rankText(a.r)}`;
    const suited = a.s === b.s ? "同花" : "不同花";
    const hi = a.r > b.r ? a : b;
    const lo = a.r > b.r ? b : a;
    return `${rankText(hi.r)}${rankText(lo.r)} · ${suited}`;
  }
  const best = evalBest(all);
  return best ? HAND_NAMES[best.rank] : "—";
}

// 起手牌昵称
const STARTING_NICKNAMES = {
  "AA": "口袋火箭 🚀",
  "KK": "牛仔 🤠",
  "QQ": "贵妇 👸",
  "JJ": "钩子 🪝",
  "AK": "大滑头 🎯",
  "AKs": "大滑头同花 ✨",
  "TT": "暴击 💥",
  "99": "九兄弟",
  "72": "垃圾牌 🗑️",
  "27": "垃圾牌 🗑️",
};
function getStartingNickname() {
  if (!myCards || myCards.length < 2) return null;
  const [a, b] = myCards;
  const r1 = rankText(a.r), r2 = rankText(b.r);
  const key = a.r === b.r ? `${r1}${r2}` :
    (a.r > b.r ? `${r1}${r2}` : `${r2}${r1}`);
  const suited = a.s === b.s;
  return STARTING_NICKNAMES[suited ? key + "s" : key] || STARTING_NICKNAMES[key] || null;
}

function cardEl(card, opts = {}) {
  const el = document.createElement("div");
  el.className = "poker-card";
  if (opts.back) { el.classList.add("back"); return el; }
  if (!card) { el.classList.add("empty"); return el; }
  // 大小王（癞子）
  if (card.joker) {
    el.classList.add("joker-card", card.joker === "big" ? "red" : "black");
    const label = card.joker === "big" ? "大王" : "小王";
    el.innerHTML = `<div class="joker-label">${label}</div><div class="joker-star">★</div>`;
    if (opts.highlight) el.classList.add("highlight");
    return el;
  }
  const info = SUIT_INFO[card.s];
  el.classList.add(info.color);
  if (opts.highlight) el.classList.add("highlight");
  el.innerHTML = `
    <div class="corner-tl">
      <span class="rank-text">${rankText(card.r)}</span>
      <span class="suit-small">${info.sym}</span>
    </div>
    <div class="center-suit">${info.sym}</div>
    <div class="corner-br">
      <span class="rank-text">${rankText(card.r)}</span>
      <span class="suit-small">${info.sym}</span>
    </div>
  `;
  return el;
}

// 公共牌：3D 双面卡（先牌背落桌，悬停一下，再翻开）
function communityCard3D(card, animate) {
  const wrap = document.createElement("div");
  wrap.className = "poker-card-flip3d";
  if (!card) {
    wrap.className = "poker-card empty";
    return wrap;
  }
  if (animate) wrap.classList.add("dealing");
  else wrap.classList.add("static");

  const back = document.createElement("div");
  back.className = "card-face card-face-back";
  wrap.appendChild(back);

  const front = document.createElement("div");
  const info = SUIT_INFO[card.s];
  front.className = `card-face card-face-front ${info.color}`;
  front.innerHTML = `
    <div class="corner-tl">
      <span class="rank-text">${rankText(card.r)}</span>
      <span class="suit-small">${info.sym}</span>
    </div>
    <div class="center-suit">${info.sym}</div>
    <div class="corner-br">
      <span class="rank-text">${rankText(card.r)}</span>
      <span class="suit-small">${info.sym}</span>
    </div>
  `;
  wrap.appendChild(front);
  return wrap;
}

function miniCardEl(card, back) {
  const el = document.createElement("div");
  el.className = "mini-card";
  if (back) { el.classList.add("back"); return el; }
  if (!card) return el;
  if (card.joker) {
    el.classList.add(card.joker === "big" ? "red" : "black");
    el.innerHTML = `<div style="font-size:8px;line-height:1.1">${card.joker === "big" ? "大" : "小"}</div><div>★</div>`;
    return el;
  }
  const info = SUIT_INFO[card.s];
  el.classList.add(info.color);
  el.innerHTML = `<div>${rankText(card.r)}</div><div>${info.sym}</div>`;
  return el;
}

// 筹码堆 HTML（按面额选 2-4 个颜色堆起）
function chipTowerHTML(stack) {
  const colors = [];
  if (stack >= 5000)      colors.push("c-purple", "c-black", "c-green", "c-red");
  else if (stack >= 1000) colors.push("c-black", "c-green", "c-red");
  else if (stack >= 500)  colors.push("c-green", "c-blue", "c-red");
  else if (stack >= 100)  colors.push("c-blue", "c-red", "c-white");
  else if (stack > 0)     colors.push("c-red", "c-white");
  if (colors.length === 0) return "";
  let html = '<div class="chip-tower">';
  colors.forEach((c, i) => {
    html += `<div class="chip ${c}" style="bottom:${i * 5}px"></div>`;
  });
  return html + "</div>";
}

function chipsForAmount(amount) {
  if (amount <= 0) return "";
  const n = Math.min(5, Math.max(1, Math.floor(Math.log10(amount + 10))));
  const colors = ["#DC2626", "#0EA5E9", "#22C55E", "#F59E0B", "#1B2333"];
  let html = "";
  for (let i = 0; i < n; i++) {
    html += `<div class="chip-mini" style="background:${colors[i % colors.length]}"></div>`;
  }
  return html;
}

// ============================================================
// 眯牌效果（同步双牌）
// ============================================================
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }
    catch { audioCtx = null; }
  }
  if (audioCtx?.state === "suspended") audioCtx.resume();
  return audioCtx;
}
function playPeekSound() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const dur = 0.18;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buf.getChannelData(0);
  // 纸张摩擦感：高频噪声 + 快速衰减
  for (let i = 0; i < data.length; i++) {
    const t = i / data.length;
    const env = Math.pow(1 - t, 2.5);  // 衰减包络
    data[i] = (Math.random() * 2 - 1) * env * 0.25;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 2500;
  filter.Q.value = 1.2;
  const gain = ctx.createGain();
  gain.gain.value = 0.6;
  src.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
  src.start();
}
function playLockSound() {
  const ctx = ensureAudio();
  if (!ctx) return;
  // 锁定声：短促"咔哒"
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.setValueAtTime(800, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(200, ctx.currentTime + 0.06);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.08);
  osc.connect(gain); gain.connect(ctx.destination);
  osc.start(); osc.stop(ctx.currentTime + 0.09);
}

function makePeekCard(card, fanSide) {
  const container = document.createElement("div");
  container.className = "peek-container " + (fanSide === "left" ? "fan-left" : "fan-right");
  container.style.setProperty("--fan-rot", fanSide === "left" ? "-6deg" : "6deg");

  const front = cardEl(card);
  front.classList.add("peek-front");
  const back = cardEl(null, { back: true });
  back.classList.add("peek-back");

  container.appendChild(front);
  container.appendChild(back);
  return container;
}

// 每张牌独立眯：点一张开一张，不点就一直牌背
function attachIndividualPeek(container) {
  const state = { progress: 0, running: false, locked: false, rafId: null, t0: 0 };
  const REVEAL_MS = 1200;

  function applyVisuals() {
    const back = container.querySelector(".peek-back");
    const tx = -state.progress * 28;
    const ty = -state.progress * 44;
    const rot = -state.progress * 32;
    back.style.transform = `translate(${tx}px, ${ty}px) rotate(${rot}deg)`;
    container.style.setProperty("--peek-amt", state.progress.toFixed(3));
    container.classList.toggle("peeking", state.progress > 0.001);
  }

  function tick() {
    if (state.locked) return;
    const now = performance.now();
    const dt = now - state.t0;
    const t = Math.min(1, dt / REVEAL_MS);
    state.progress = t * t * (3 - 2 * t);  // smoothstep
    applyVisuals();
    if (state.progress >= 1) {
      state.locked = true;
      state.progress = 1;
      applyVisuals();
      container.classList.add("locked");
      container.classList.add("locked-snap");
      playLockSound();
      hidePeekHint();
      setTimeout(() => container.classList.remove("locked-snap"), 360);
      state.rafId = null;
      return;
    }
    state.rafId = requestAnimationFrame(tick);
  }

  container.addEventListener("click", (e) => {
    if (state.locked || state.running) return;
    e.preventDefault();
    e.stopPropagation();
    state.running = true;
    state.t0 = performance.now();
    playPeekSound();
    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = requestAnimationFrame(tick);
  });
}

function hidePeekHint() {
  if (peekHint) peekHint.style.display = "none";
}

// ============================================================
// 屏幕切换
// ============================================================
function showScreen(name) {
  const screenZjh = $("#screen-zjh");
  for (const s of [screenLobby, screenRoom, screenGame, screenZjh]) s?.classList.remove("active");
  ({ lobby: screenLobby, room: screenRoom, game: screenGame, zjh: screenZjh }[name])?.classList.add("active");
}

// ============================================================
// 大厅
// ============================================================
$("#btn-create").addEventListener("click", () => {
  const name = inputName.value.trim();
  if (!name) return (lobbyError.textContent = "请输入昵称");
  lobbyError.textContent = "";
  localStorage.setItem("nickname", name);
  socket.emit("room:create", { name, playerId: myPlayerId }, (resp) => {
    if (resp.ok) {
      if (resp.playerId) myPlayerId = resp.playerId;
      saveResumeState(resp.room.code, name);
      enterRoom(resp.room);
    } else lobbyError.textContent = resp.error || "创建失败";
  });
});

$("#btn-join").addEventListener("click", () => {
  const name = inputName.value.trim();
  const code = inputCode.value.trim().toUpperCase();
  if (!name) return (lobbyError.textContent = "请输入昵称");
  if (!code || code.length !== 4) return (lobbyError.textContent = "请输入 4 位房间号");
  lobbyError.textContent = "";
  localStorage.setItem("nickname", name);
  socket.emit("room:join", { name, code, playerId: myPlayerId }, (resp) => {
    if (resp.ok) {
      if (resp.playerId) myPlayerId = resp.playerId;
      saveResumeState(code, name);
      enterRoom(resp.room);
    } else lobbyError.textContent = resp.error || "加入失败";
  });
});

inputCode.addEventListener("keydown", (e) => { if (e.key === "Enter") $("#btn-join").click(); });

function enterRoom(room) {
  myRoom = room;
  roomCodeEl.textContent = room.code;
  showScreen("room");
  renderRoom();
}

let prevRoom = null;

function routeScreen(room) {
  const isZjh = room.config?.gameType === "zhajinhua";
  if (room.phase === "lobby") {
    if (!screenRoom.classList.contains("active")) showScreen("room");
    renderRoom();
  } else if (room.phase === "game-end") {
    showScreen(isZjh ? "zjh" : "game");
    renderGameEnd();
  } else if (room.phase === "round-end") {
    showScreen(isZjh ? "zjh" : "game");
    if (isZjh) renderGameZjh();
    else renderRoundEnd();
  } else {
    if (isZjh) {
      if (!$("#screen-zjh")?.classList.contains("active")) showScreen("zjh");
      renderGameZjh();
    } else {
      if (!screenGame.classList.contains("active")) showScreen("game");
      renderGame();
    }
  }
}

socket.on("room:update", (room) => {
  const before = prevRoom;
  myRoom = room;
  detectAndTriggerEffects(before, room);
  routeScreen(room);
  prevRoom = JSON.parse(JSON.stringify(room));
  // 房主才显示「解散房间」按钮
  $("#btn-dissolve").style.display = (room.host === myPlayerId) ? "block" : "none";
});

// 房主解散房间
$("#btn-dissolve").addEventListener("click", () => {
  if (!confirm("确定解散房间？所有人都会被请出。")) return;
  socket.emit("room:dissolve", {}, (resp) => {
    if (!resp.ok) alert(resp.error || "解散失败");
  });
});
socket.on("room:dissolved", () => {
  clearResumeState();
  alert("房间已解散，返回大厅");
  location.reload();
});

// ============================================================
// CG 特效检测
// ============================================================
// 飞行筹码：从一个 rect 飞到另一个 rect
function flyChipsBetween(fromRect, toRect, count) {
  if (!fromRect || !toRect) return;
  for (let i = 0; i < count; i++) {
    setTimeout(() => {
      const chip = document.createElement("div");
      chip.className = "flying-chip";
      chip.style.left = `${fromRect.left + fromRect.width / 2 - 13}px`;
      chip.style.top = `${fromRect.top + fromRect.height / 2 - 13}px`;
      // 微小起点偏移让多个不重叠
      chip.style.marginLeft = `${(Math.random() - 0.5) * 14}px`;
      chip.style.marginTop = `${(Math.random() - 0.5) * 14}px`;
      document.body.appendChild(chip);
      void chip.offsetWidth;
      const dx = (toRect.left + toRect.width / 2) - (fromRect.left + fromRect.width / 2);
      const dy = (toRect.top + toRect.height / 2) - (fromRect.top + fromRect.height / 2);
      chip.style.transform = `translate(${dx}px, ${dy}px) scale(0.55) rotate(${Math.random() * 360}deg)`;
      chip.style.opacity = "0.3";
      setTimeout(() => chip.remove(), 700);
    }, i * 70);
  }
}

function getPlayerSeatRect(playerId) {
  if (playerId === myPlayerId) {
    const el = document.querySelector(".my-seat");
    return el ? el.getBoundingClientRect() : null;
  }
  const el = document.querySelector(`.opponent-seat[data-pid="${playerId}"]`);
  return el ? el.getBoundingClientRect() : null;
}
function getPotRect() {
  const el = document.querySelector(".pot-display");
  return el ? el.getBoundingClientRect() : null;
}

function flyChipFromPlayerToPot(playerId, count) {
  const from = getPlayerSeatRect(playerId);
  const to = getPotRect();
  flyChipsBetween(from, to, count);
}
function flyChipsFromPotToWinner(playerId, count) {
  const from = getPotRect();
  const to = getPlayerSeatRect(playerId);
  flyChipsBetween(from, to, count);
}

// 底池金额变化时冒小气泡
function showPotBubble(diff) {
  const pot = document.querySelector(".pot-display");
  if (!pot) return;
  const bubble = document.createElement("div");
  bubble.className = "pot-bubble";
  bubble.textContent = `+$${diff}`;
  bubble.style.left = "50%";
  bubble.style.top = "0";
  pot.appendChild(bubble);
  setTimeout(() => bubble.remove(), 1600);
}

function detectAndTriggerEffects(before, now) {
  if (!now.game) return;

  // 炸金花走独立 PK 特效分支
  if (now.config?.gameType === "zhajinhua") {
    detectZjhEffects(before?.game, now.game);
    if (now.zjhShout && now.zjhShout.seq !== lastZjhShoutSeq) {
      lastZjhShoutSeq = now.zjhShout.seq;
      triggerZjhStreakShout(now.zjhShout);
    }
    if (now.zjhTitleFlash && now.zjhTitleFlash.seq !== lastZjhTitleFlashSeq) {
      lastZjhTitleFlashSeq = now.zjhTitleFlash.seq;
      triggerZjhTitles(now.zjhTitleFlash.titles || []);
    }
    return;
  }

  // 新一手 → 重置 hand-end 标记
  if (before?.handNumber !== now.handNumber) {
    handEndShown = false;
  }

  // 1. All-in 全屏特效
  if (before?.game?.players) {
    for (const np of now.game.players) {
      const bp = before.game.players.find((x) => x.id === np.id);
      if (np.allIn && bp && !bp.allIn) {
        triggerAllInEffect(np.name);
        break;
      }
    }
  }

  // 2. 加注震屏
  if (before?.game?.currentBet !== undefined && now.game.currentBet !== undefined) {
    if (now.game.currentBet >= before.game.currentBet * 2 && now.game.currentBet >= 50) {
      triggerScreenShake();
    }
  }

  // 2.5. 玩家下注增加 → 飞筹码到底池（同阶段内才算下注，phase 切换会重置 bet=0 不算）
  if (before?.game?.players && before.game.phase === now.game.phase) {
    for (const np of now.game.players) {
      const bp = before.game.players.find((x) => x.id === np.id);
      if (!bp) continue;
      if (np.bet > bp.bet) {
        const diff = np.bet - bp.bet;
        const cnt = Math.min(4, Math.max(1, Math.floor(Math.log10(diff + 1) * 1.5)));
        // 延迟一下等 DOM 渲染
        setTimeout(() => flyChipFromPlayerToPot(np.id, cnt), 30);
      }
    }
  }

  // 2.6. 底池金额变化冒气泡
  if (before?.game?.pot !== undefined && now.game.pot > before.game.pot) {
    const diff = now.game.pot - before.game.pot;
    setTimeout(() => showPotBubble(diff), 30);
  }

  // 3. 翻牌 / 转牌 / 河牌 → 给新公共牌加翻牌动画
  const prevCommLen = before?.game?.community?.length || 0;
  const newCommLen = now.game.community?.length || 0;
  if (newCommLen > prevCommLen) {
    pendingFlipFrom = prevCommLen;
    playFlipSound(newCommLen - prevCommLen);
    // 荷官也动一下
    if (dealerFigure) {
      dealerFigure.classList.remove("dealing");
      void dealerFigure.offsetWidth;
      dealerFigure.classList.add("dealing");
    }
  }

  // 4. 本手赢家彩带 + 大牌型特效 + 筹码飞向赢家
  if (now.game.phase === "hand-end" && now.game.winners && !handEndShown) {
    handEndShown = true;
    triggerWinnerConfetti(now.game.winners);
    // 筹码从底池飞向赢家
    setTimeout(() => {
      for (const w of now.game.winners) {
        const cnt = Math.min(6, Math.max(2, Math.floor(Math.log10(w.amount + 1) * 1.5)));
        flyChipsFromPotToWinner(w.player, cnt);
      }
    }, 300);
    // 取赢家中最高的 hand rank
    let maxRank = 0;
    for (const w of now.game.winners) {
      if (w.rank && w.rank > maxRank) maxRank = w.rank;
    }
    if (maxRank >= 5) {
      triggerEpicHandEffect(maxRank);
    } else {
      playWinChord();
    }
  }
}

let handEndShown = false;
let pendingFlipFrom = -1;

// 全屏 All-in 闪光
function triggerAllInEffect(playerName) {
  const flash = document.createElement("div");
  flash.className = "allin-flash";
  flash.innerHTML = `
    <div class="allin-text">ALL IN</div>
    <div class="allin-sub">${escapeHtml(playerName)} 全下！</div>
  `;
  document.body.appendChild(flash);
  setTimeout(() => flash.remove(), 1600);
  playBoomSound();
}

// 屏幕震
function triggerScreenShake() {
  const target = document.querySelector(".card-game");
  if (!target) return;
  target.classList.remove("shake");
  void target.offsetWidth;
  target.classList.add("shake");
  setTimeout(() => target.classList.remove("shake"), 450);
}

// 彩带
function triggerWinnerConfetti(winners) {
  const container = document.createElement("div");
  container.className = "confetti-container";
  document.body.appendChild(container);

  const colors = ["#FCD34D", "#F59E0B", "#DC2626", "#FFFFFF", "#22C55E", "#3B82F6"];
  for (let i = 0; i < 80; i++) {
    const piece = document.createElement("div");
    piece.className = "confetti-piece";
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = colors[Math.floor(Math.random() * colors.length)];
    piece.style.width = `${6 + Math.random() * 8}px`;
    piece.style.height = `${10 + Math.random() * 8}px`;
    piece.style.animationDuration = `${2.5 + Math.random() * 1.5}s`;
    piece.style.animationDelay = `${Math.random() * 0.5}s`;
    if (Math.random() > 0.5) piece.style.borderRadius = "50%";
    container.appendChild(piece);
  }
  setTimeout(() => container.remove(), 4500);

  // 赢家座位也来个 celebrate 动画
  setTimeout(() => {
    for (const w of winners) {
      const seats = document.querySelectorAll(".opponent-seat.winner, .my-seat");
      seats.forEach((s) => {
        if (w.player === myPlayerId && s.classList.contains("my-seat")) s.classList.add("celebrating");
        else if (s.classList.contains("winner")) s.classList.add("celebrating");
      });
      setTimeout(() => {
        document.querySelectorAll(".celebrating").forEach((s) => s.classList.remove("celebrating"));
      }, 900);
    }
  }, 50);
}

// 底池热度
function updatePotHeat(amount) {
  const el = document.querySelector(".table-center .pot-display");
  if (!el) return;
  el.classList.remove("hot", "spicy", "molten");
  if (amount >= 2000) el.classList.add("molten");
  else if (amount >= 1000) el.classList.add("spicy");
  else if (amount >= 500) el.classList.add("hot");
}

// ============================================================
// 梦幻炸金花 · PK 特效检测（挂在 room:update 的状态变化上）
// ============================================================
function detectZjhEffects(bg, ng) {
  if (!ng) return;
  const phaseChanged = bg?.phase !== ng.phase;

  // 0. 随机事件卡（每手开局可能翻出）
  if (ng.event && ng.event.seq !== lastZjhEventSeq) {
    lastZjhEventSeq = ng.event.seq;
    triggerZjhEventCard(ng.event);
  }

  // 1. 进入「庄家决定」→ 战鼓 + 横幅紧张
  if (phaseChanged && ng.phase === "decision") {
    playZjhDrum(4);
    setTimeout(() => $("#zjh-dealer-banner")?.classList.add("tense"), 30);
  }
  if (phaseChanged && bg?.phase === "decision") {
    setTimeout(() => $("#zjh-dealer-banner")?.classList.remove("tense"), 30);
  }

  // 2. 庄家留人 → 被点名的闲家聚光
  const prevKept = bg?.keptIds || [];
  const nowKept = ng.keptIds || [];
  const newlyKept = nowKept.filter((id) => !prevKept.includes(id));
  if (newlyKept.length > 0) {
    playZjhDrum(1);
    newlyKept.forEach((id) => triggerZjhHeadAnim(id, "just-spotlight"));
  }

  // 3. 闲家逐个「服 / 不服」反应
  if (bg?.players && ng.players) {
    for (const np of ng.players) {
      const bp = bg.players.find((x) => x.id === np.id);
      if (!bp) continue;
      if (bp.decision !== "服" && np.decision === "服") {
        playZjhFold();
        triggerZjhHeadAnim(np.id, "just-fold");
      }
      if (bp.decision !== "不服" && np.decision === "不服") {
        playZjhFight();
        triggerZjhHeadAnim(np.id, "just-fight");
        triggerScreenShake();
      }
    }
  }

  // 4. 本手结算：有开牌对决 → PK 对撞；之后金币雨 + 胜利音
  if (!bg?.lastResults && ng.lastResults) {
    const r = ng.lastResults;
    const hasShowdown = !r.dealerSurrendered && (r.results || []).some(
      (x) => x.type === "player-win" || x.type === "dealer-win" || x.type === "tie"
    );
    if (hasShowdown) {
      triggerZjhClash();
      playZjhClash();
      setTimeout(() => { triggerZjhCoinRain(); playZjhCoins(10); playZjhVictory(); }, 750);
      setTimeout(() => triggerZjhDrinkOrder(r), 1000);
    } else {
      triggerZjhCoinRain();
      playZjhCoins(8);
      setTimeout(() => playZjhVictory(), 200);
      setTimeout(() => triggerZjhDrinkOrder(r), 350);
    }
    if (r.titles && r.titles.length) triggerZjhTitles(r.titles);
  }
}

// 称号（偷鸡大王 / 抓鸡哥）：全屏卡 + 语音配音 + 音效
const ZJH_TITLE_ICONS = {
  "偷鸡大王": "🐔", "抓鸡哥": "🦅", "胆小鬼": "😱",
  "细狗，能不能喝啊": "🐕", "算了你别做庄了": "🙅", "酒神": "🍷",
};
// 荣誉类（红底）：抓鸡哥/酒神；其余（贬义/搞笑）土黄底
const ZJH_TITLE_HONOR = { "抓鸡哥": 1, "酒神": 1 };
function triggerZjhTitles(titles) {
  titles.forEach((t, i) => {
    setTimeout(() => {
      const icon = ZJH_TITLE_ICONS[t.title] || "🏅";
      const honor = ZJH_TITLE_HONOR[t.title];
      // 语音：称号文案已随 flashZjhTitles 推到公屏，统一走公屏语音队列（renderZjhPublicScreen），
      // 这里不再单独发声，避免重复念 & cancel 打断队列里的下注/服不服播报
      // 音效
      t.title === "酒神" ? playZjhVictory() : playBoomSound();
      playZjhVictory();
      triggerScreenShake();
      // 全屏称号卡
      const overlay = document.createElement("div");
      overlay.className = "zjh-title-overlay";
      overlay.innerHTML = `
        <div class="zjh-title-card ${honor ? "catch" : "steal"}">
          <div class="zjh-title-icon">${icon}</div>
          <div class="zjh-title-label">${escapeHtml(t.title)}</div>
          <div class="zjh-title-name">${escapeHtml(t.playerName)}</div>
        </div>
      `;
      document.body.appendChild(overlay);
      const close = () => overlay.remove();
      overlay.addEventListener("click", close);
      setTimeout(close, 3000);
    }, 600 + i * 2600);
  });
}

// 给某个闲家头像加一次性动画 class（渲染后再加，动画结束移除）
function triggerZjhHeadAnim(pid, cls) {
  setTimeout(() => {
    const el = document.querySelector(`.zjh-head[data-pid="${pid}"]`);
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 850);
  }, 60);
}

// 全屏 VS 对撞
function triggerZjhClash() {
  const el = document.createElement("div");
  el.className = "zjh-clash";
  el.innerHTML = `<div class="zjh-clash-vs">VS</div>`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1000);
}

// 金币雨
function triggerZjhCoinRain() {
  const container = document.createElement("div");
  container.className = "coin-rain";
  document.body.appendChild(container);
  const coins = ["🪙", "💰", "🟡", "🪙", "💵"];
  for (let i = 0; i < 28; i++) {
    const piece = document.createElement("div");
    piece.className = "coin-rain-piece";
    piece.textContent = coins[Math.floor(Math.random() * coins.length)];
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.fontSize = `${20 + Math.random() * 18}px`;
    piece.style.animationDuration = `${1.6 + Math.random() * 1.4}s`;
    piece.style.animationDelay = `${Math.random() * 0.6}s`;
    container.appendChild(piece);
  }
  setTimeout(() => container.remove(), 3500);
}

// 结算后弹「喝酒令」全屏卡 + 喝酒王点名
function triggerZjhDrinkOrder(r) {
  const tally = {};
  const add = (name, n) => { if (name && n > 0) tally[name] = (tally[name] || 0) + n; };
  if (r.dealerSelfDrinks) add(r.dealerName, r.dealerSelfDrinks);
  for (const row of r.results || []) {
    if (!row.drinks) continue;
    if (row.drinker === "player") add(row.playerName, row.drinks);
    else if (row.drinker === "dealer") add(r.dealerName, row.drinks);
    else if (row.drinker === "both") { add(row.playerName, row.drinks); add(r.dealerName, row.drinks); }
  }
  const entries = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return;   // 全留 / 没人喝
  const maxN = entries[0][1];
  const kings = entries.filter(([, n]) => n === maxN).map(([name]) => name);

  const overlay = document.createElement("div");
  overlay.className = "zjh-drink-overlay";
  const rows = entries.map(([name, n]) =>
    `<div class="zjh-do-row ${n === maxN ? "king" : ""}"><span>${escapeHtml(name)}</span><span>🍺 ${fmtDrinks(n)}</span></div>`
  ).join("");
  overlay.innerHTML = `
    <div class="zjh-do-card">
      <div class="zjh-do-title">🍺 喝 酒 令 ${r.doubleDrinks ? '<span style="color:var(--bear)">✖️2</span>' : ''} 🍺</div>
      <div class="zjh-do-list">${rows}</div>
      <div class="zjh-do-king">👑 喝酒王 ${kings.map(escapeHtml).join("、")} · 干 ${fmtDrinks(maxN)}！</div>
      <div class="zjh-do-hint">（点击关闭）</div>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener("click", close);
  setTimeout(close, 5500);
}

// 随机事件卡
let lastZjhEventSeq = null;
const ZJH_EVENT_INFO = {
  cheers: { icon: "🍻", title: "全场干杯", desc: () => "所有人干 1 口！", sound: () => playZjhVictory() },
  chosen: { icon: "👉", title: "天选之子", desc: (ev) => `${ev.targetName}，干 2 口！`, sound: () => playZjhFight() },
  truth:  { icon: "💋", title: "真心话 or 喝", desc: (ev) => `${ev.targetName}：回答真心话，否则干 3 口！`, sound: () => playZjhFight() },
  double: { icon: "✖️2", title: "天降双倍", desc: () => "本手所有喝酒量翻倍！", sound: () => playZjhClash() },
};
function triggerZjhEventCard(ev) {
  const info = ZJH_EVENT_INFO[ev.type];
  if (!info) return;
  info.sound?.();
  triggerScreenShake();
  const overlay = document.createElement("div");
  overlay.className = "zjh-event-overlay";
  const desc = typeof info.desc === "function" ? info.desc(ev) : info.desc;
  overlay.innerHTML = `
    <div class="zjh-event-card">
      <div class="zjh-event-icon">${info.icon}</div>
      <div class="zjh-event-title">${info.title}</div>
      <div class="zjh-event-desc">${escapeHtml(desc)}</div>
      <div class="zjh-do-hint">（点击关闭）</div>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener("click", close);
  setTimeout(close, 4000);
}

// 连输起哄（顶部横幅 toast，避免和居中的喝酒令卡重叠）
let lastZjhShoutSeq = null;
let lastZjhTitleFlashSeq = null;
function triggerZjhStreakShout(shout) {
  setTimeout(() => {
    playZjhFold();
    const names = shout.players.map((p) => `${p.name}(连输${p.streak})`).join("、");
    const toast = document.createElement("div");
    toast.className = "zjh-shout-toast";
    toast.textContent = `😈 ${names} 手气太背，罚酒 ${fmtDrinks(shout.penalty)}！`;
    document.body.appendChild(toast);
    setTimeout(() => toast.classList.add("show"), 20);
    setTimeout(() => {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 400);
    }, 3500);
  }, 1200);
}

// 单次"啪"翻牌音
function playSingleFlipClick() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(420, t);
  osc.frequency.exponentialRampToValueAtTime(120, t + 0.08);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.18, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
  osc.connect(gain); gain.connect(ctx.destination);
  osc.start(t); osc.stop(t + 0.12);
}

// 落桌"沙"声
function playDealSwoosh() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.18), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const p = i / data.length;
    const env = Math.pow(1 - p, 3);
    data[i] = (Math.random() * 2 - 1) * env * 0.22;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filt = ctx.createBiquadFilter();
  filt.type = "bandpass";
  filt.frequency.value = 1800;
  filt.Q.value = 1.5;
  src.connect(filt); filt.connect(ctx.destination);
  src.start(t);
}

// n 张公共牌依次出场：每张先 swoosh 落桌，再 click 翻开
function playFlipSound(n) {
  const STAGGER_MS = 350;      // 与 animationDelay 同步
  const SWOOSH_AT_MS = 0;      // 落桌
  const CLICK_AT_MS = 500;     // 翻开时
  for (let i = 0; i < n; i++) {
    const cardStart = i * STAGGER_MS;
    setTimeout(() => playDealSwoosh(), cardStart + SWOOSH_AT_MS);
    setTimeout(() => playSingleFlipClick(), cardStart + CLICK_AT_MS);
  }
}

// 重低音"砰"
function playBoomSound() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  // 60Hz 正弦扫频
  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(160, t);
  osc.frequency.exponentialRampToValueAtTime(40, t + 0.4);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.45, t + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
  osc.connect(gain); gain.connect(ctx.destination);
  osc.start(t); osc.stop(t + 0.55);

  // 噪声爆点叠加
  const buf = ctx.createBuffer(1, ctx.sampleRate * 0.15, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const fade = 1 - i / data.length;
    data[i] = (Math.random() * 2 - 1) * fade * fade * 0.4;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filt = ctx.createBiquadFilter();
  filt.type = "lowpass";
  filt.frequency.value = 1200;
  src.connect(filt); filt.connect(ctx.destination);
  src.start(t);
}

// 胜利和弦 C-E-G
function playWinChord() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  const freqs = [523.25, 659.25, 783.99]; // C5 E5 G5
  freqs.forEach((f, i) => {
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(f, t);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t + i * 0.08);
    gain.gain.exponentialRampToValueAtTime(0.18, t + i * 0.08 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t + i * 0.08); osc.stop(t + 1.05);
  });
}

// ============================================================
// 梦幻炸金花 · PK 音效（全部 Web Audio 合成，无需素材）
// ============================================================
// 紧张战鼓（庄家审牌聚焦）：连续低频鼓点，渐强
function playZjhDrum(beats = 4) {
  const ctx = ensureAudio();
  if (!ctx) return;
  for (let i = 0; i < beats; i++) {
    const t = ctx.currentTime + i * 0.22;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(115, t);
    osc.frequency.exponentialRampToValueAtTime(55, t + 0.18);
    const gain = ctx.createGain();
    const vol = 0.16 + i * 0.045;          // 越敲越紧张
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.22);
  }
}

// 认怂泄气（选"服"）：下行 + 闷
function playZjhFold() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = "sawtooth";
  osc.frequency.setValueAtTime(440, t);
  osc.frequency.exponentialRampToValueAtTime(70, t + 0.45);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.15, t + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
  const filt = ctx.createBiquadFilter();
  filt.type = "lowpass";
  filt.frequency.value = 900;
  osc.connect(filt); filt.connect(gain); gain.connect(ctx.destination);
  osc.start(t); osc.stop(t + 0.55);
}

// 战意迸发（选"不服"）：上扬号角 + 低频冲击
function playZjhFight() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  [0, 0.5].forEach((det) => {
    const osc = ctx.createOscillator();
    osc.type = "square";
    osc.frequency.setValueAtTime(180, t);
    osc.frequency.exponentialRampToValueAtTime(520 + det * 110, t + 0.18);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.11, t + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    const filt = ctx.createBiquadFilter();
    filt.type = "lowpass";
    filt.frequency.value = 2200;
    osc.connect(filt); filt.connect(gain); gain.connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.42);
  });
  playBoomSound();
}

// 牌面对撞 PK：金属撞击爆点 + 共鸣 + 低频
function playZjhClash() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.3), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const p = i / data.length;
    data[i] = (Math.random() * 2 - 1) * Math.pow(1 - p, 1.5) * 0.5;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filt = ctx.createBiquadFilter();
  filt.type = "bandpass";
  filt.frequency.value = 3200;
  filt.Q.value = 0.8;
  src.connect(filt); filt.connect(ctx.destination);
  src.start(t);
  [1245, 1860, 2490].forEach((f) => {
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = f;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.1, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.55);
  });
  playBoomSound();
}

// 胜利琶音（PK 赢 / 拿底池）：激昂上行
function playZjhVictory() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  const freqs = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
  freqs.forEach((f, i) => {
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(f, t + i * 0.1);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t + i * 0.1);
    gain.gain.exponentialRampToValueAtTime(0.2, t + i * 0.1 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.1 + 0.9);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t + i * 0.1); osc.stop(t + i * 0.1 + 0.95);
  });
}

// 金币雨叮当（结算撒金币）
function playZjhCoins(n = 9) {
  const ctx = ensureAudio();
  if (!ctx) return;
  for (let i = 0; i < n; i++) {
    const t = ctx.currentTime + i * 0.06 + Math.random() * 0.03;
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    const f = 1800 + Math.random() * 1400;
    osc.frequency.setValueAtTime(f, t);
    osc.frequency.exponentialRampToValueAtTime(f * 0.7, t + 0.08);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.08, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.14);
  }
}

socket.on("game:your-cards", ({ cards }) => {
  myCards = cards;
  if (myRoom?.phase === "playing") renderMyHole();
});

// ============================================================
// 房间
// ============================================================
function renderRoom() {
  if (!myRoom) return;
  roomCodeEl.textContent = myRoom.code;
  playerCountEl.textContent = myRoom.players.length;
  playerListEl.innerHTML = "";
  for (const p of myRoom.players) {
    const li = document.createElement("li");
    li.innerHTML = `<span>${escapeHtml(p.name)}</span>`;
    if (p.id === myRoom.host) li.classList.add("host");
    if (p.id === myPlayerId) li.classList.add("self");
    playerListEl.appendChild(li);
  }

  const isHost = myRoom.host === myPlayerId;
  const canStart = isHost && myRoom.players.length >= 2;
  btnStart.disabled = !canStart;

  if (!isHost) {
    btnStart.textContent = "等房主开始游戏…";
    roomHint.textContent = "只有房主能开始游戏 / 改配置";
  } else if (myRoom.players.length < 2) {
    btnStart.textContent = "开始游戏（等更多人）";
    roomHint.textContent = "至少 2 人房主才能开始";
  } else {
    btnStart.textContent = "开始游戏";
    roomHint.textContent = "全员到齐后点开始";
  }

  if (myRoom.config) {
    if (document.activeElement !== configBuyin) configBuyin.value = myRoom.config.buyIn;
    if (document.activeElement !== configSB) configSB.value = myRoom.config.smallBlind;
    if (document.activeElement !== configBB) configBB.value = myRoom.config.bigBlind;
  }
  configHostTag.style.display = isHost ? "inline-block" : "none";
  configBuyin.disabled = !isHost;
  configSB.disabled = !isHost;
  configBB.disabled = !isHost;

  // 游戏类型显示
  const gt = myRoom.config?.gameType || "holdem";
  btnGameHoldem.classList.toggle("active", gt === "holdem");
  btnGameZjh.classList.toggle("active", gt === "zhajinhua");
  btnGameHoldem.disabled = !isHost;
  btnGameZjh.disabled = !isHost;
  // 炸金花隐藏盲注配置
  cfgHoldemGrid.style.display = gt === "zhajinhua" ? "none" : "grid";
}

// 游戏类型切换
btnGameHoldem.addEventListener("click", () => {
  if (myRoom?.host !== myPlayerId) return;
  socket.emit("room:config", {
    gameType: "holdem",
    buyIn: configBuyin.value,
    smallBlind: configSB.value,
    bigBlind: configBB.value,
  }, (resp) => {
    if (!resp.ok) configError.textContent = resp.error || "切换失败";
  });
});
btnGameZjh.addEventListener("click", () => {
  if (myRoom?.host !== myPlayerId) return;
  socket.emit("room:config", {
    gameType: "zhajinhua",
    buyIn: configBuyin.value,
    smallBlind: configSB.value,
    bigBlind: configBB.value,
  }, (resp) => {
    if (!resp.ok) configError.textContent = resp.error || "切换失败";
  });
});

function pushConfig() {
  if (myRoom?.host !== myPlayerId) return;
  socket.emit("room:config", {
    gameType: myRoom.config?.gameType || "holdem",
    buyIn: configBuyin.value,
    smallBlind: configSB.value,
    bigBlind: configBB.value,
  }, (resp) => {
    if (!resp.ok) configError.textContent = resp.error || "配置无效";
    else configError.textContent = "";
  });
}

let configDebounce;
for (const el of [configBuyin, configSB, configBB]) {
  el.addEventListener("input", () => {
    clearTimeout(configDebounce);
    configDebounce = setTimeout(pushConfig, 400);
  });
  el.addEventListener("blur", pushConfig);
}

$("#btn-copy").addEventListener("click", async () => {
  if (!myRoom) return;
  try {
    await navigator.clipboard.writeText(myRoom.code);
    $("#btn-copy").textContent = "✓ 已复制";
    setTimeout(() => ($("#btn-copy").textContent = "复制房间号"), 1500);
  } catch {
    alert(`房间号：${myRoom.code}`);
  }
});

$("#btn-leave").addEventListener("click", () => {
  clearResumeState();
  location.reload();
});
btnStart.addEventListener("click", () => {
  socket.emit("game:start", {}, (resp) => {
    if (!resp.ok) alert(resp.error || "开始失败");
  });
});

// ============================================================
// 游戏渲染
// ============================================================
const PHASE_NAMES = {
  preflop: "翻前", flop: "翻牌", turn: "转牌",
  river: "河牌", showdown: "摊牌", "hand-end": "本手结束",
};

function renderGame() {
  if (!myRoom || !myRoom.game) {
    renderWaitingRebuy();
    return;
  }
  // 进入正常游戏，确保 round-end / game-end 节点隐藏
  roundEndSection.style.display = "none";
  gameEndSection.style.display = "none";
  const g = myRoom.game;

  gameRoomCodeEl.textContent = myRoom.code;
  roundNumEl.textContent = myRoom.roundNumber || 1;
  handInRoundEl.textContent = myRoom.handInRound || 1;
  handsPerRoundEl.textContent = myRoom.handsPerRound || 30;
  phaseBadge.textContent = PHASE_NAMES[g.phase] || g.phase;
  potAmountEl.textContent = `$${g.pot}`;
  potChipsEl.innerHTML = chipsForAmount(g.pot);

  // 公共牌：用 3D 双面卡，新出的会动画翻开
  communityCardsEl.innerHTML = "";
  for (let i = 0; i < 5; i++) {
    const card = g.community[i];
    if (!card) {
      const empty = document.createElement("div");
      empty.className = "poker-card empty";
      communityCardsEl.appendChild(empty);
      continue;
    }
    const shouldAnimate = pendingFlipFrom >= 0 && i >= pendingFlipFrom;
    const el = communityCard3D(card, shouldAnimate);
    if (shouldAnimate) {
      el.style.animationDelay = `${(i - pendingFlipFrom) * 0.35}s`;
    }
    communityCardsEl.appendChild(el);
  }
  pendingFlipFrom = -1;

  // 底池热度
  updatePotHeat(g.pot);

  // 圆桌：对手 + 自己
  renderOpponentSeats(g);
  renderMySeatHeader(g);

  renderMyHole();

  // 当我的筹码=0 时显示补充积分 UI
  const meRoom = myRoom.players.find((p) => p.id === myPlayerId);
  const hasPendingRebuy = myRoom.rebuyRequests?.some((r) => r.playerId === myPlayerId);
  if (meRoom && meRoom.stack === 0 && myRoom.phase === "playing") {
    rebuySelfSection.style.display = "block";
    if (hasPendingRebuy) {
      btnRebuyRequest.disabled = true;
      btnRebuyRequest.textContent = "已申请";
      rebuyPendingMsg.style.display = "block";
    } else {
      btnRebuyRequest.disabled = false;
      btnRebuyRequest.textContent = "申请补充积分";
      rebuyPendingMsg.style.display = "none";
      rebuyAmountInput.value = myRoom.config.buyIn;
    }
  } else {
    rebuySelfSection.style.display = "none";
  }

  // 房主的批准面板
  if (myRoom.host === myPlayerId && myRoom.rebuyRequests?.length > 0) {
    rebuyHostSection.style.display = "block";
    rebuyRequestList.innerHTML = "";
    for (const r of myRoom.rebuyRequests) {
      const li = document.createElement("li");
      li.innerHTML = `
        <div class="req-info"><strong>${escapeHtml(r.playerName)}</strong> 申请 <span class="req-amount">$${r.amount}</span></div>
        <div class="req-actions">
          <button class="danger" data-action="reject" data-id="${r.id}">拒绝</button>
          <button class="primary" data-action="approve" data-id="${r.id}">同意</button>
        </div>
      `;
      rebuyRequestList.appendChild(li);
    }
  } else {
    rebuyHostSection.style.display = "none";
  }

  // 子阶段处理
  if (g.phase === "hand-end") {
    showWinner(g);
    actionControls.style.display = "none";
    waitingTurn.style.display = "none";
    myTimerEl.style.display = "none";
    stopTimerTick();
  } else if (g.currentPlayerIdx >= 0 && g.players[g.currentPlayerIdx]?.id === myPlayerId) {
    winnerSection.style.display = "none";
    actionControls.style.display = "block";
    waitingTurn.style.display = "none";
    myTimerEl.style.display = "block";
    renderActions(g);
    startTimerTick(myRoom.actionDeadline, true);
  } else {
    winnerSection.style.display = "none";
    actionControls.style.display = "none";
    myTimerEl.style.display = "none";
    if (me) {  // 我还在牌局，等他人
      waitingTurn.style.display = "block";
      waitingName.textContent = g.players[g.currentPlayerIdx]?.name || "...";
      startTimerTick(myRoom.actionDeadline, false);
    } else {
      // 我没在牌局（出局，看戏）
      waitingTurn.style.display = "none";
    }
  }

  // 历史
  actionHistoryList.innerHTML = "";
  for (const h of g.actionHistory || []) {
    const li = document.createElement("li");
    li.innerHTML = `<span class="by">${escapeHtml(h.player)}</span><span class="what">${escapeHtml(h.action)}</span>`;
    actionHistoryList.appendChild(li);
  }
}

function renderWaitingRebuy() {
  // 等 rebuy 中
  actionControls.style.display = "none";
  waitingTurn.style.display = "none";
  myTimerEl.style.display = "none";
  winnerSection.style.display = "block";
  $("#winner-title").textContent = "⏳ 等待补充积分";
  winnerDetail.innerHTML = "<div class='winner-row'>有玩家在申请补充积分，等房主决定…</div>";
}

function renderOpponentSeats(g) {
  if (!opponentSeatsEl) return;
  opponentSeatsEl.innerHTML = "";

  const showHoles = g.phase === "hand-end" && g.handResults;
  const myIdx = g.players.findIndex((p) => p.id === myPlayerId);
  // 对手按"从我左手第一个开始顺时针"的顺序排
  const opponents = [];
  if (myIdx >= 0) {
    for (let k = 1; k < g.players.length; k++) {
      opponents.push({ p: g.players[(myIdx + k) % g.players.length], origIdx: (myIdx + k) % g.players.length });
    }
  } else {
    // 我已出局/不在场，全部当对手
    g.players.forEach((p, idx) => opponents.push({ p, origIdx: idx }));
  }
  const N = opponents.length;
  if (N === 0) return;

  // 圆弧分布在桌子上半 270°（135° → 405°）
  const startDeg = 135;
  const arc = 270;

  opponents.forEach(({ p, origIdx }, k) => {
    const thetaDeg = startDeg + (k + 1) * arc / (N + 1);
    const theta = (thetaDeg * Math.PI) / 180;
    const leftPct = 50 + 42 * Math.cos(theta);
    const topPct = 50 + 45 * Math.sin(theta);

    const seat = document.createElement("div");
    seat.className = "opponent-seat";
    seat.dataset.pid = p.id;
    if (origIdx === g.currentPlayerIdx && g.phase !== "hand-end") seat.classList.add("active");
    if (p.folded) seat.classList.add("folded");
    if (p.allIn) seat.classList.add("allin");
    if (g.winners?.some((w) => w.player === p.id)) seat.classList.add("winner");
    // 离线检测：从 room.players 拿 online 状态
    const rp = myRoom.players.find((x) => x.id === p.id);
    if (rp && rp.online === false) seat.classList.add("offline");
    seat.style.left = `${leftPct}%`;
    seat.style.top = `${topPct}%`;

    let marker = "";
    if (origIdx === g.dealerIdx) marker = '<span class="seat-marker">D</span>';
    else if (origIdx === g.sbIdx) marker = '<span class="seat-marker">SB</span>';
    else if (origIdx === g.bbIdx) marker = '<span class="seat-marker">BB</span>';

    seat.innerHTML = `
      <div class="seat-name">${marker}${escapeHtml(p.name)}</div>
      <div class="seat-stack">$${p.stack}</div>
      ${chipTowerHTML(p.stack)}
    `;
    if (p.bet > 0) {
      const betEl = document.createElement("div");
      betEl.className = "seat-bet";
      betEl.textContent = `$${p.bet}`;
      seat.appendChild(betEl);
    }
    if (p.folded) {
      const s = document.createElement("div"); s.className = "seat-status folded";
      s.textContent = "弃"; seat.appendChild(s);
    } else if (p.allIn) {
      const s = document.createElement("div"); s.className = "seat-status allin";
      s.textContent = "全下"; seat.appendChild(s);
    }

    // 小牌
    const mini = document.createElement("div");
    mini.className = "seat-mini-cards";
    if (showHoles && p.hole && !p.folded) {
      for (const c of p.hole) mini.appendChild(miniCardEl(c, false));
    } else if (!p.folded && g.phase !== "hand-end") {
      mini.appendChild(miniCardEl(null, true));
      mini.appendChild(miniCardEl(null, true));
    }
    seat.appendChild(mini);

    opponentSeatsEl.appendChild(seat);
  });
}

function renderMySeatHeader(g) {
  const me = g.players.find((p) => p.id === myPlayerId);
  const myIdx = g.players.findIndex((p) => p.id === myPlayerId);
  const meRoom = myRoom.players.find((p) => p.id === myPlayerId);

  // 我的标记
  let marker = "";
  if (myIdx === g.dealerIdx) marker = '<span class="seat-marker">D</span>';
  else if (myIdx === g.sbIdx) marker = '<span class="seat-marker">SB</span>';
  else if (myIdx === g.bbIdx) marker = '<span class="seat-marker">BB</span>';

  const myName = meRoom?.name || "你";
  mySeatNameEl.innerHTML = `${marker}${escapeHtml(myName)}`;

  // 高亮当前回合
  const isMyTurn = myIdx === g.currentPlayerIdx && g.phase !== "hand-end";
  mySeatEl.classList.toggle("active", isMyTurn);

  // 筹码 + 本轮下注
  if (me) {
    myStackInline.textContent = `$${me.stack}${me.bet > 0 ? ` · 本轮 $${me.bet}` : ""}`;
  } else {
    myStackInline.textContent = meRoom ? `$${meRoom.stack}` : "";
  }
}

function renderMyHole() {
  // 检测换手 → 清空旧的眯牌容器
  const currentHand = myRoom?.handNumber || 0;
  if (currentHand !== lastHandNumber) {
    lastHandNumber = currentHand;
    if (peekHint) peekHint.style.display = "inline";
    // 新一手 → 显示起手昵称（如果有）
    const nicknameEl = $("#starting-nickname");
    if (nicknameEl) {
      const nick = getStartingNickname();
      if (nick) {
        nicknameEl.textContent = nick;
        nicknameEl.style.display = "block";
      } else {
        nicknameEl.style.display = "none";
      }
    }
  }

  // 牌型强度指示
  const strengthEl = $("#hand-strength");
  if (strengthEl) {
    if (myCards?.length === 2 && myRoom?.game?.phase && myRoom.game.phase !== "hand-end") {
      strengthEl.textContent = "🎯 " + describeMyHand();
      strengthEl.style.display = "inline-block";
    } else {
      strengthEl.style.display = "none";
    }
  }

  myHoleCardsEl.innerHTML = "";
  if (!myCards || myCards.length === 0) {
    myHoleCardsEl.innerHTML = '<div style="opacity:.6;font-size:13px;color:rgba(255,255,255,0.5)">未发牌</div>';
    return;
  }
  const myGamePlayer = myRoom?.game?.players?.find((p) => p.id === myPlayerId);
  const autoReveal = myRoom?.game?.phase === "hand-end";

  if (autoReveal) {
    for (const c of myCards) {
      const el = cardEl(c);
      if (myGamePlayer?.folded) el.style.opacity = "0.4";
      myHoleCardsEl.appendChild(el);
    }
  } else {
    myCards.forEach((c, idx) => {
      const fanSide = idx === 0 ? "left" : "right";
      const peek = makePeekCard(c, fanSide);
      if (myGamePlayer?.folded) peek.style.opacity = "0.4";
      myHoleCardsEl.appendChild(peek);
      attachIndividualPeek(peek);
    });
  }
}

function renderActions(g) {
  const me = g.players.find((p) => p.id === myPlayerId);
  if (!me) return;
  const toCall = g.currentBet - me.bet;

  toCallInfo.innerHTML = toCall > 0
    ? `需跟注 <strong>$${toCall}</strong>　（当前下注 $${g.currentBet}）`
    : `无需跟注（可看牌 / 加注）`;

  actionButtons.innerHTML = "";
  raiseControls.style.display = "none";
  actionError.textContent = "";

  actionButtons.appendChild(mkBtn("弃牌", "ghost", () => act("fold")));
  if (toCall === 0) {
    actionButtons.appendChild(mkBtn("看牌", "primary", () => act("check")));
  } else {
    const callAmount = Math.min(toCall, me.stack);
    actionButtons.appendChild(mkBtn(`跟 $${callAmount}`, "primary", () => act("call")));
  }

  const minRaiseTo = g.currentBet + (g.minRaise || g.bigBlind);
  const maxRaiseTo = me.bet + me.stack;
  if (maxRaiseTo > g.currentBet) {
    actionButtons.appendChild(mkBtn("加注", "gold", () => {
      raiseControls.style.display = "block";
      raiseAmountInput.value = Math.min(maxRaiseTo, minRaiseTo);
      raiseAmountInput.min = minRaiseTo;
      raiseAmountInput.max = maxRaiseTo;
      raiseAmountInput.focus();
    }));
  }
  if (me.stack > 0) {
    actionButtons.appendChild(mkBtn(`全下 $${me.stack}`, "danger", () => {
      if (confirm(`全下 $${me.stack}?`)) act("allin");
    }));
  }

  const quickWrap = $("#raise-controls .raise-quick");
  quickWrap.innerHTML = "";
  for (const mult of [2, 3]) {
    const b = document.createElement("button");
    b.textContent = `×${mult}`;
    b.addEventListener("click", () => {
      const target = Math.min(maxRaiseTo, g.currentBet * mult);
      raiseAmountInput.value = Math.max(minRaiseTo, target);
    });
    quickWrap.appendChild(b);
  }
  const btnPot = document.createElement("button");
  btnPot.textContent = "底池";
  btnPot.addEventListener("click", () => {
    const target = Math.min(maxRaiseTo, g.pot + g.currentBet);
    raiseAmountInput.value = Math.max(minRaiseTo, target);
  });
  quickWrap.appendChild(btnPot);
  const btnQAllIn = document.createElement("button");
  btnQAllIn.textContent = "全下";
  btnQAllIn.addEventListener("click", () => { raiseAmountInput.value = maxRaiseTo; });
  quickWrap.appendChild(btnQAllIn);

  $("#btn-confirm-raise").onclick = () => {
    const v = Math.floor(Number(raiseAmountInput.value));
    if (!v) return (actionError.textContent = "加注金额无效");
    if (v >= maxRaiseTo) act("allin");
    else act("raise", v);
  };
}

function mkBtn(text, cls, onClick) {
  const b = document.createElement("button");
  b.textContent = text;
  b.className = cls;
  b.addEventListener("click", onClick);
  return b;
}

function act(action, raiseTo) {
  socket.emit("game:action", { action, raiseTo }, (resp) => {
    if (!resp.ok) actionError.textContent = resp.error || "操作失败";
  });
}

function showWinner(g) {
  winnerSection.style.display = "block";
  $("#winner-title").textContent = "🏆 这手赢家";
  let html = "";
  if (g.winners) {
    for (const w of g.winners) {
      const p = g.players.find((pp) => pp.id === w.player);
      html += `<div class="winner-row">🏆 <strong>${escapeHtml(p?.name || "?")}</strong> 赢 $${w.amount}${w.handName ? ` · ${w.handName}` : ""}${w.reason ? ` · ${w.reason}` : ""}</div>`;
    }
  }
  if (g.handResults && Object.keys(g.handResults).length > 1) {
    html += `<div style="margin-top:8px;font-size:12px;opacity:.85">摊牌：`;
    const parts = [];
    for (const pid of Object.keys(g.handResults)) {
      const p = g.players.find((pp) => pp.id === pid);
      parts.push(`${escapeHtml(p?.name || "?")} · ${g.handResults[pid].handName}`);
    }
    html += parts.join(" · ") + `</div>`;
  }
  winnerDetail.innerHTML = html;
}

// ============================================================
// 梦幻炸金花 渲染
// ============================================================
const ZJH_PHASE_NAMES = {
  dealing: "发牌中", betting: "下注中", decision: "庄家决定",
  challenge: "服不服", showdown: "比牌中", "round-end": "本手结束", "dealer-done": "换庄家",
};

let zjhKeepSelection = [];   // 庄家当前选择留下的玩家 ID（最多 2）
let zjhDealerPeeked = false; // 庄家本手是否已选择「看大家的牌」
let lastZjhPhase = null;     // 上一次渲染的 phase（用于进入决定阶段时重置 peeked）

// 头像（按 id 稳定分配）
const ZJH_AVATARS = ["😎","🤠","😈","🤡","👽","🤖","🦊","🐯","🦁","🐵","🐸","🐼","🦄","🐲","👻","🐮","🐷","🐹"];
function avatarFor(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return ZJH_AVATARS[h % ZJH_AVATARS.length];
}

function renderGameZjh() {
  if (!myRoom || !myRoom.game) return;
  const g = myRoom.game;
  // 每次新进入「决定阶段」重置庄家偷看状态（让他先只看自己牌）
  if (g.phase === "decision" && lastZjhPhase !== "decision") zjhDealerPeeked = false;
  lastZjhPhase = g.phase;

  $("#zjh-phase-badge").textContent = ZJH_PHASE_NAMES[g.phase] || g.phase;
  $("#zjh-round").textContent = g.bettingRound || 1;
  $("#zjh-deck-remaining").textContent = g.deckRemaining;

  // 庄家横幅
  const dealer = g.players[g.dealerIdx];
  $("#zjh-dealer-avatar").textContent = dealer ? avatarFor(dealer.id) : "👑";
  $("#zjh-dealer-name").textContent = dealer ? dealer.name : "—";
  const dealerCardsEl = $("#zjh-dealer-cards");
  dealerCardsEl.innerHTML = "";
  if (dealer?.cards && dealer.cards.length > 0) {
    for (const c of dealer.cards) dealerCardsEl.appendChild(cardEl(c));
  } else {
    dealerCardsEl.appendChild(cardEl(null, { back: true }));
    dealerCardsEl.appendChild(cardEl(null, { back: true }));
  }

  // 闲家人头网格
  renderZjhHeads(g);

  // 我的信息
  const meRoom = myRoom.players.find((p) => p.id === myPlayerId);
  $("#zjh-my-avatar").textContent = avatarFor(myPlayerId);
  $("#zjh-my-name").textContent = meRoom?.name || "你";
  $("#zjh-my-stack").textContent = `🍺 ${fmtDrinks(zjhDrinkOf(myPlayerId))}`;

  // 我的手牌
  const myGamePlayer = g.players.find((p) => p.id === myPlayerId);
  const myCardsEl = $("#zjh-my-cards");
  myCardsEl.innerHTML = "";
  if (myGamePlayer?.cards && myGamePlayer.cards.length > 0) {
    for (const c of myGamePlayer.cards) myCardsEl.appendChild(cardEl(c));
  } else {
    myCardsEl.innerHTML = '<div style="opacity:.6;font-size:13px;color:rgba(255,255,255,0.5)">未发牌 / 已出局</div>';
  }

  const strEl = $("#zjh-my-strength");
  if (myGamePlayer?.cards?.length === 2) {
    strEl.textContent = "🎯 " + describeZjhMyHand(myGamePlayer.cards);
    strEl.style.display = "inline-block";
  } else {
    strEl.style.display = "none";
  }

  renderZjhActions(g, myGamePlayer);
  renderZjhResults(g);
  renderZjhDrinkBoard();
  renderZjhPublicScreen();
}

// 闲家人头网格（不含庄家、不含自己）
function renderZjhHeads(g) {
  const grid = $("#zjh-players-grid");
  grid.innerHTML = "";
  const showReveal = g.phase === "showdown" || g.phase === "round-end";
  // 庄家在「决定阶段」还没点「看大家的牌」时，把闲家的牌盖成牌背
  const iAmDealer = g.dealerIdx === g.players.findIndex((p) => p.id === myPlayerId);
  const hideOthers = g.phase === "decision" && iAmDealer && !zjhDealerPeeked;

  // 闲家 = 非庄家。自己如果是闲家也在网格里高亮
  const heads = g.players.filter((p, i) => i !== g.dealerIdx);
  $("#zjh-player-count").textContent = heads.length;

  for (const p of heads) {
    const isMe = p.id === myPlayerId;
    const head = document.createElement("div");
    head.className = "zjh-head";
    head.dataset.pid = p.id;
    if (isMe) head.classList.add("self");
    if (g.keptIds?.includes(p.id)) head.classList.add("kept");
    if (p.decision === "服") head.classList.add("folded");
    if (p.decision === "不服") head.classList.add("fighting");
    if (g.bettingTurn >= 0 && g.players[g.bettingTurn]?.id === p.id) head.classList.add("active");

    // 决定状态徽章
    let statusHtml = "";
    if (p.decision === "服") statusHtml = '<div class="zjh-head-status fold">服</div>';
    else if (p.decision === "不服") statusHtml = '<div class="zjh-head-status open">开</div>';
    else if (p.decision === "kept") statusHtml = '<div class="zjh-head-status keep">留</div>';

    // 牌（可见时显示；庄家未"看大家牌"时盖成牌背）
    let cardsHtml = "";
    if (!hideOthers && p.cards && p.cards.length > 0) {
      cardsHtml = `<div class="zjh-head-cards">${p.cards.map(zjhCardChip).join("")}</div>`;
    } else if (p.hasCards) {
      cardsHtml = `<div class="zjh-head-cards"><span class="card-chip back-chip"></span><span class="card-chip back-chip"></span></div>`;
    }

    head.innerHTML = `
      <div class="zjh-head-avatar">${avatarFor(p.id)}</div>
      <div class="zjh-head-name">${escapeHtml(p.name)}${isMe ? " (你)" : ""}</div>
      <div class="zjh-head-stack">🍺 ${fmtDrinks(zjhDrinkOf(p.id))}</div>
      ${p.currentBet > 0 ? `<div class="zjh-head-bet">下 $${p.currentBet}</div>` : ""}
      ${cardsHtml}
      ${statusHtml}
    `;
    grid.appendChild(head);
  }
}

// 小卡片 HTML（用于庄家审牌行内显示）
function zjhCardChip(card) {
  if (!card) return "??";
  if (card.joker) {
    const label = card.joker === "big" ? "大王" : "小王";
    return `<span class="card-chip gold">${label}</span>`;
  }
  const info = SUIT_INFO[card.s];
  return `<span class="card-chip ${info.color}">${rankText(card.r)}${info.sym}</span>`;
}

function describeZjhMyHand(cards) {
  // 简化版牌型描述（不导入服务端引擎，直接判断）
  const [a, b] = cards;
  if (a.joker || b.joker) return "癞子手牌（含王）";
  if (a.r === 2 && b.r === 5 && a.s !== b.s) return "二五特殊！";
  if (a.r === 5 && b.r === 2 && a.s !== b.s) return "二五特殊！";
  if (a.r === b.r) return "可凑纯豹子 " + rankText(a.r);
  const sameS = a.s === b.s;
  const diff = Math.abs(a.r - b.r);
  if (sameS && diff <= 2) return "可凑同花顺";
  if (sameS) return "可凑同花";
  if (diff <= 2 && diff >= 1) return "可凑顺子";
  return "可凑对子";
}

function renderZjhOpponentSeats(g) {
  const seatsEl = $("#zjh-opponent-seats");
  seatsEl.innerHTML = "";
  const myIdx = g.players.findIndex((p) => p.id === myPlayerId);
  if (myIdx < 0) return;
  // 对手 = 除了自己以外的所有人（包括庄家）
  const others = [];
  for (let k = 1; k < g.players.length; k++) {
    const idx = (myIdx + k) % g.players.length;
    others.push({ p: g.players[idx], origIdx: idx });
  }
  const N = others.length;
  if (N === 0) return;
  const startDeg = 135, arc = 270;
  others.forEach(({ p, origIdx }, k) => {
    const thetaDeg = startDeg + (k + 1) * arc / (N + 1);
    const theta = (thetaDeg * Math.PI) / 180;
    const left = 50 + 42 * Math.cos(theta);
    const top = 50 + 45 * Math.sin(theta);
    const seat = document.createElement("div");
    seat.className = "opponent-seat zjh-seat";
    seat.dataset.pid = p.id;
    if (origIdx === g.dealerIdx) seat.classList.add("dealer-seat");
    if (g.keptIds?.includes(p.id)) seat.classList.add("active");  // 留 = 高亮
    seat.style.left = `${left}%`;
    seat.style.top = `${top}%`;

    const marker = origIdx === g.dealerIdx ? '<span class="seat-marker">庄</span>' : "";
    let statusBadge = "";
    if (p.decision === "服") statusBadge = '<div class="seat-status folded">服</div>';
    else if (p.decision === "不服") statusBadge = '<div class="seat-status allin">开</div>';
    else if (p.decision === "kept") statusBadge = '<div class="seat-status" style="background:var(--amber);color:#fff">留</div>';

    seat.innerHTML = `
      <div class="seat-name">${marker}${escapeHtml(p.name)}</div>
      <div class="seat-stack">$${p.stack}</div>
      ${p.currentBet > 0 ? `<div class="seat-bet">$${p.currentBet}</div>` : ""}
      ${statusBadge}
    `;

    // 牌（仅在牌可见时显示）
    if (p.cards && p.cards.length > 0) {
      const cardsDiv = document.createElement("div");
      cardsDiv.className = "zjh-seat-cards";
      for (const c of p.cards) cardsDiv.appendChild(miniCardEl(c, false));
      seat.appendChild(cardsDiv);
    } else if (p.hasCards) {
      const cardsDiv = document.createElement("div");
      cardsDiv.className = "zjh-seat-cards";
      cardsDiv.appendChild(miniCardEl(null, true));
      cardsDiv.appendChild(miniCardEl(null, true));
      seat.appendChild(cardsDiv);
    }

    seatsEl.appendChild(seat);
  });
}

function renderZjhActions(g, myGamePlayer) {
  const actionArea = $("#zjh-action-area");
  const waiting = $("#zjh-waiting");
  const content = $("#zjh-action-content");
  $("#zjh-action-error").textContent = "";

  if (!myGamePlayer) {
    actionArea.style.display = "none";
    waiting.style.display = "none";
    return;
  }

  const iAmDealer = g.dealerIdx === g.players.findIndex(p => p.id === myPlayerId);

  // 下注阶段
  if (g.phase === "betting") {
    if (g.bettingTurn >= 0 && g.players[g.bettingTurn].id === myPlayerId) {
      actionArea.style.display = "block";
      waiting.style.display = "none";
      content.innerHTML = `
        <div class="to-call-info">轮到你押注（押几口酒，4 口 = 1 杯）</div>
        <div class="zjh-bet-row">
          <button class="primary" data-bet="1">1 口</button>
          <button class="primary" data-bet="2">2 口</button>
          <button class="primary" data-bet="3">3 口</button>
          <button class="primary" data-bet="4">1 杯</button>
        </div>
      `;
      content.querySelectorAll("[data-bet]").forEach(btn => {
        btn.addEventListener("click", () => {
          socket.emit("zjh:bet", { amount: parseInt(btn.dataset.bet) }, resp => {
            if (!resp.ok) $("#zjh-action-error").textContent = resp.error || "下注失败";
          });
        });
      });
    } else {
      actionArea.style.display = "none";
      waiting.style.display = "block";
      const turnP = g.bettingTurn >= 0 ? g.players[g.bettingTurn] : null;
      $("#zjh-waiting-text").textContent = `等待 ${turnP?.name || "..."} 下注`;
    }
    return;
  }

  // 庄家决定阶段：庄家审牌 + 选 0-2 家不开
  if (g.phase === "decision") {
    if (iAmDealer) {
      actionArea.style.display = "block";
      waiting.style.display = "none";
      const myCards = myGamePlayer.cards;
      const myHandDesc = myCards ? describeZjhMyHand(myCards) : "";
      // step1：庄家先只看自己的牌，可换牌认怂或看大家牌
      if (!zjhDealerPeeked) {
        content.innerHTML = `
          <div class="zjh-dealer-self">你的牌：${myCards ? myCards.map(zjhCardChip).join("") : "?"} <span class="zjh-self-hand">${myHandDesc}</span></div>
          <div class="to-call-info">先看你自己的牌。嫌小可以换牌（罚自己 1 杯，闲家牌和下注都不动）；或看大家的牌做决定。</div>
          <div class="actions">
            <button class="primary" id="zjh-peek-all">👀 看大家的牌</button>
            <button class="danger" id="zjh-redraw">🔄 牌太小，换牌（罚我 1 杯）</button>
          </div>
        `;
        $("#zjh-peek-all").addEventListener("click", () => { zjhDealerPeeked = true; renderGameZjh(); });
        $("#zjh-redraw").addEventListener("click", () => {
          socket.emit("zjh:redraw", {}, (resp) => {
            if (!resp.ok) $("#zjh-action-error").textContent = resp.error || "换牌失败";
          });
        });
        return;
      }
      const candidates = g.players.filter((p, i) =>
        i !== g.dealerIdx && p.hasCards && p.currentBet > 0
      );
      let html = `
        <div class="zjh-dealer-self">
          你的牌：${myCards ? myCards.map(zjhCardChip).join("") : "?"} <span class="zjh-self-hand">${myHandDesc}</span>
        </div>
        <div class="to-call-info">${g.maxKeep > 0 ? `看清每家的牌，点"留"可放过（最多 ${g.maxKeep} 家，钱不动牌保留），其余开牌` : `本局 ${g.players.length} 人，必须全开比大小`}</div>
        <div class="zjh-review-list">
      `;
      for (const c of candidates) {
        const sel = zjhKeepSelection.includes(c.id);
        const cardsHtml = c.cards ? c.cards.map(zjhCardChip).join("") : "??";
        const handDesc = c.cards ? describeZjhMyHand(c.cards) : "";
        html += `
          <div class="zjh-review-row ${sel ? "kept" : ""}" data-keep="${c.id}">
            <span class="rev-name">${escapeHtml(c.name)}</span>
            <span class="rev-cards">${cardsHtml}</span>
            <span class="rev-hand">${handDesc}</span>
            <span class="rev-bet">$${c.currentBet}</span>
            <span class="rev-keep-tag">${sel ? "✓ 留" : "留?"}</span>
          </div>
        `;
      }
      html += `
        </div>
        <div class="actions">
          <button class="primary" id="zjh-confirm-keep">确认决定（其余开牌比大小）</button>
          <button class="danger" id="zjh-surrender">我投降（赔各家 1 倍）</button>
        </div>
      `;
      content.innerHTML = html;
      content.querySelectorAll("[data-keep]").forEach(row => {
        row.addEventListener("click", () => {
          const pid = row.dataset.keep;
          if (zjhKeepSelection.includes(pid)) {
            zjhKeepSelection = zjhKeepSelection.filter(x => x !== pid);
          } else {
            if (zjhKeepSelection.length >= g.maxKeep) {
              $("#zjh-action-error").textContent = g.maxKeep === 0 ? "本局必须全开" : `最多留 ${g.maxKeep} 家`;
              return;
            }
            zjhKeepSelection.push(pid);
          }
          renderGameZjh();
        });
      });
      $("#zjh-confirm-keep").addEventListener("click", () => {
        socket.emit("zjh:dealer-keep", { keepIds: zjhKeepSelection }, resp => {
          if (!resp.ok) $("#zjh-action-error").textContent = resp.error || "失败";
          else zjhKeepSelection = [];
        });
      });
      $("#zjh-surrender").addEventListener("click", () => {
        if (!confirm("确定投降？将赔每个下注的闲家 1 倍。")) return;
        socket.emit("zjh:surrender", {}, resp => {
          if (!resp.ok) $("#zjh-action-error").textContent = resp.error || "失败";
          else zjhKeepSelection = [];
        });
      });
    } else {
      actionArea.style.display = "none";
      waiting.style.display = "block";
      $("#zjh-waiting-text").textContent = "庄家正在看牌决定，请等待…";
    }
    return;
  }

  // 挑战阶段：按座位顺序一家一家选 服/不服（庄家牌保密，大家看每家表态+结果）
  if (g.phase === "challenge") {
    const turnP = g.players[g.respondTurn];
    if (turnP && turnP.id === myPlayerId) {
      actionArea.style.display = "block";
      waiting.style.display = "none";
      content.innerHTML = `
        <div class="to-call-info">轮到你了，庄家问你：<strong>服不服？</strong></div>
        <div class="zjh-respond-row">
          <button class="ghost" data-resp="服">服了（喝 ${fmtDrinks(myGamePlayer.currentBet)}）</button>
          <button class="danger" data-resp="不服">不服（开牌·输赢 ${fmtDrinks(myGamePlayer.currentBet * 2)}）</button>
        </div>
      `;
      content.querySelectorAll("[data-resp]").forEach(btn => {
        btn.addEventListener("click", () => {
          socket.emit("zjh:respond", { response: btn.dataset.resp }, resp => {
            if (!resp.ok) $("#zjh-action-error").textContent = resp.error || "操作失败";
          });
        });
      });
    } else {
      actionArea.style.display = "none";
      waiting.style.display = "block";
      $("#zjh-waiting-text").textContent = turnP ? `轮到 ${escapeHtml(turnP.name)} 表态：服 还是 不服？👀` : "结算中…";
    }
    return;
  }

  // round-end
  if (g.phase === "round-end") {
    actionArea.style.display = "none";
    waiting.style.display = "block";
    $("#zjh-waiting-text").textContent = "结算中，下一手即将开始…";
    return;
  }

  // dealer-done
  if (g.phase === "dealer-done") {
    actionArea.style.display = "none";
    waiting.style.display = "block";
    $("#zjh-waiting-text").textContent = "本庄家任期结束，准备换下家…";
    return;
  }

  actionArea.style.display = "none";
  waiting.style.display = "none";
}

function renderZjhResults(g) {
  const sec = $("#zjh-results-section");
  // 挑战阶段先显示已表态的中间结果（庄家牌还没亮，吊胃口）
  const inChallenge = g.phase === "challenge" && (g.showdownResults || []).length > 0;
  const r = g.lastResults || (inChallenge ? { dealerName: "庄家", dealerHand: "牌还没亮，猜！", results: g.showdownResults } : null);
  if (!r) {
    sec.style.display = "none";
    return;
  }
  sec.style.display = "block";
  const surrenderTxt = r.dealerSurrendered
    ? ` <span style="color:var(--bear);font-weight:800">🏳️ 投降，自罚🍺${fmtDrinks(r.dealerSelfDrinks || 0)}</span>`
    : '';
  let html = `<div style="font-size:13px;margin-bottom:8px;">庄家 <strong>${escapeHtml(r.dealerName)}</strong> · ${r.dealerHand}${surrenderTxt}</div>`;
  for (const row of r.results) {
    const typeMap = {
      fold: { label: "服", cls: "fold", amt: `押${row.amount}口` },
      kept: { label: "留", cls: "kept", amt: "—" },
      "player-win": { label: "赢", cls: "player-win", amt: `押${row.amount}口` },
      "dealer-win": { label: "输", cls: "dealer-win", amt: `押${row.amount}口` },
      tie: { label: "平·庄赢", cls: "dealer-win", amt: `押${row.amount}口` },
    };
    const t = typeMap[row.type] || { label: "?", cls: "", amt: "" };
    // 挑战阶段只出输赢，不显示牌型（牌没亮，到结算才揭晓）
    const handInfo = (!inChallenge && row.playerHand) ? `${row.playerHand}` : "";
    let drinkTxt = "";
    if (row.drinks > 0) {
      if (row.drinker === "player") drinkTxt = `🍺${fmtDrinks(row.drinks)}`;
      else if (row.drinker === "dealer") drinkTxt = `🍺庄家${fmtDrinks(row.drinks)}`;
      else if (row.drinker === "both") drinkTxt = `🍺各${fmtDrinks(row.drinks)}`;
    }
    html += `
      <div class="zjh-result-row">
        <span class="name">${escapeHtml(row.playerName)}</span>
        <span style="font-size:11px;color:rgba(0,0,0,0.6)">${handInfo}</span>
        <span class="type ${t.cls}">${t.label}</span>
        <span class="amount">${t.amt}</span>
        <span class="zjh-drink-tag">${drinkTxt}</span>
      </div>
    `;
  }
  $("#zjh-results-content").innerHTML = html;
}

// 口/杯换算显示（4 口 = 1 杯）
function fmtDrinks(n) {
  n = Math.max(0, Math.floor(n || 0));
  if (n === 0) return "0 口";
  const cups = Math.floor(n / 4), gulps = n % 4;
  if (cups > 0 && gulps > 0) return `${cups} 杯 ${gulps} 口`;
  if (cups > 0) return `${cups} 杯`;
  return `${gulps} 口`;
}
// 某玩家今晚累计欠酒（计分榜负分）
function zjhDrinkOf(pid) {
  return (myRoom?.zjhDrinkTally && myRoom.zjhDrinkTally[pid]) || 0;
}

// 喝酒计分榜（整局累计，只记欠酒；从 room.zjhDrinkTally 渲染）
function renderZjhDrinkBoard() {
  const board = $("#zjh-drink-board");
  if (!board) return;
  const tally = myRoom?.zjhDrinkTally || {};
  const entries = Object.entries(tally).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) { board.style.display = "none"; return; }
  board.style.display = "block";
  const total = entries.reduce((s, [, n]) => s + n, 0);
  let html = "";
  entries.forEach(([pid, n], i) => {
    const p = myRoom.players.find((x) => x.id === pid);
    const name = p ? p.name : "?";
    const isMe = pid === myPlayerId;
    const crown = i === 0 ? "👑 " : `${i + 1} `;
    html += `
      <div class="zjh-drink-row ${i === 0 ? "king" : ""}">
        <span class="zjh-drink-rank">${crown}</span>
        <span class="zjh-drink-name">${avatarFor(pid)} ${escapeHtml(name)}${isMe ? " (你)" : ""}</span>
        <span class="zjh-drink-count">🍺 ${fmtDrinks(n)}</span>
      </div>
    `;
  });
  html += `<div class="zjh-drink-total">全场今晚已干 ${fmtDrinks(total)}</div>`;
  $("#zjh-drink-board-content").innerHTML = html;
}

// ===== 公屏语音播报（队列：逐条朗读、互不打断）=====
const _spokenPublicSeqs = new Set();
let _publicVoiceReady = false;
const _publicSpeakQueue = [];
let _publicSpeaking = false;

// 去掉 emoji / 装饰括号，避免朗读器把符号念出来
function _stripForSpeech(text) {
  return String(text)
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/[「」『』【】（）()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function _drainPublicSpeech() {
  if (_publicSpeaking) return;
  if (!("speechSynthesis" in window)) return;
  const next = _publicSpeakQueue.shift();
  if (next == null) return;
  _publicSpeaking = true;
  try {
    const u = new SpeechSynthesisUtterance(next);
    u.lang = "zh-CN"; u.rate = 1.08; u.pitch = 1.05; u.volume = 1;
    u.onend = u.onerror = () => { _publicSpeaking = false; _drainPublicSpeech(); };
    window.speechSynthesis.speak(u);
  } catch (e) { _publicSpeaking = false; }
}
function speakPublic(text) {
  const clean = _stripForSpeech(text);
  if (clean) { _publicSpeakQueue.push(clean); _drainPublicSpeech(); }
}

// 公屏:系统播报(下注 / 服不服 / 连输罚酒 / 喝酒令 / 称号) + 逐条语音配音
function renderZjhPublicScreen() {
  const list = $("#zjh-public-list");
  if (!list) return;
  const msgs = myRoom?.zjhPublicMsgs || [];

  // 语音：只念新增消息；刷新/进房时已有的历史消息标记为已念、不朗读
  for (const m of msgs) {
    if (_spokenPublicSeqs.has(m.seq)) continue;
    _spokenPublicSeqs.add(m.seq);
    if (_publicVoiceReady) speakPublic(m.text);
  }
  _publicVoiceReady = true;

  if (msgs.length === 0) {
    list.innerHTML = `<div class="zjh-public-empty">开局后，下注、服不服、罚酒都会播报在这里</div>`;
    return;
  }
  list.innerHTML = msgs.map((m, i) =>
    `<div class="zjh-public-msg ${i === msgs.length - 1 ? "latest" : ""}">${escapeHtml(m.text)}</div>`
  ).join("");
  list.scrollTop = list.scrollHeight;   // 始终滚到最新
}

function renderRoundEnd() {
  // 隐藏其他
  $("#action-controls").style.display = "none";
  $("#waiting-turn").style.display = "none";
  $("#winner-section").style.display = "none";
  $("#my-timer").style.display = "none";
  $("#rebuy-self-section").style.display = "none";
  $("#rebuy-host-section").style.display = "none";
  $("#game-end-section").style.display = "none";
  stopTimerTick();
  roundEndSection.style.display = "block";

  roundEndNum.textContent = myRoom.roundNumber || 1;
  roundEndTbody.innerHTML = "";
  const winners = myRoom.roundWinners || [];
  winners.forEach((w, i) => {
    const tr = document.createElement("tr");
    if (w.id === myPlayerId) tr.classList.add("self");
    tr.innerHTML = `
      <td>${i + 1} ${i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : ""}</td>
      <td>${escapeHtml(w.name)}</td>
      <td>$${w.stack}</td>
      <td class="${w.net > 0 ? "net-positive" : w.net < 0 ? "net-negative" : ""}">${w.net >= 0 ? "+" : ""}$${w.net}</td>
    `;
    roundEndTbody.appendChild(tr);
  });

  const isHost = myRoom.host === myPlayerId;
  roundEndActions.style.display = isHost ? "flex" : "none";
  roundEndWait.style.display = isHost ? "none" : "block";
}

function renderGameEnd() {
  showScreen("game");
  $("#action-controls").style.display = "none";
  $("#waiting-turn").style.display = "none";
  $("#winner-section").style.display = "none";
  $("#my-timer").style.display = "none";
  $("#rebuy-self-section").style.display = "none";
  $("#rebuy-host-section").style.display = "none";
  $("#round-end-section").style.display = "none";
  stopTimerTick();
  gameEndSection.style.display = "block";
  const winner = myRoom.players.find((p) => p.id === myRoom.gameWinner) || myRoom.players[0];
  gameWinnerText.innerHTML = `<strong>${escapeHtml(winner.name)}</strong> 拿下全部筹码 $${winner.stack}`;
  btnRestart.style.display = myRoom.host === myPlayerId ? "block" : "none";
}

btnRestart.addEventListener("click", () => {
  socket.emit("game:restart", {}, (resp) => {
    if (!resp.ok) alert(resp.error || "重开失败");
    gameEndSection.style.display = "none";
  });
});

btnNextRound.addEventListener("click", () => {
  socket.emit("round:next", {}, (resp) => {
    if (!resp.ok) alert(resp.error || "失败");
  });
});
btnFinishGame.addEventListener("click", () => {
  if (!confirm("确定结束本局？所有筹码结算成最终战绩。")) return;
  socket.emit("round:finish", {}, (resp) => {
    if (!resp.ok) alert(resp.error || "失败");
  });
});
$("#btn-leave-game").addEventListener("click", () => {
  clearResumeState();
  location.reload();
});

// ============================================================
// 倒计时
// ============================================================
let timerIntervalId = null;
function stopTimerTick() {
  if (timerIntervalId) { clearInterval(timerIntervalId); timerIntervalId = null; }
  myTimerBarFill.style.width = "100%";
  myTimerEl.classList.remove("danger");
}
function startTimerTick(deadline, isMine) {
  stopTimerTick();
  if (!deadline) return;
  const update = () => {
    const remain = Math.max(0, deadline - Date.now());
    const sec = Math.ceil(remain / 1000);
    if (isMine) {
      myTimerNumEl.textContent = sec;
      myTimerBarFill.style.width = `${Math.min(100, (remain / 60000) * 100)}%`;
      myTimerEl.classList.toggle("danger", sec <= 10);
    } else {
      waitingTimerNum.textContent = sec;
    }
    if (remain <= 0) stopTimerTick();
  };
  update();
  timerIntervalId = setInterval(update, 250);
}

// ============================================================
// 补充积分
// ============================================================
btnRebuyRequest.addEventListener("click", () => {
  const amt = Math.floor(Number(rebuyAmountInput.value) || 0);
  if (amt < 100) return alert("最少补充 100");
  socket.emit("rebuy:request", { amount: amt }, (resp) => {
    if (!resp.ok) alert(resp.error || "申请失败");
  });
});

rebuyRequestList.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const id = parseFloat(btn.dataset.id);
  const action = btn.dataset.action;
  socket.emit(`rebuy:${action}`, { requestId: id }, (resp) => {
    if (!resp.ok) alert(resp.error || "操作失败");
  });
});

socket.on("rebuy:approved", ({ amount }) => {
  showToast(`✅ 房主同意了，已加 $${amount}`);
});
socket.on("rebuy:rejected", () => {
  showToast(`❌ 房主拒绝了你的申请`);
});
socket.on("rebuy:incoming", ({ playerName, amount }) => {
  // 只通知房主
  showToast(`📥 ${playerName} 申请 $${amount}`);
});

function showToast(text) {
  const t = document.createElement("div");
  t.textContent = text;
  t.style.cssText = `
    position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
    background: linear-gradient(180deg, #1F2937 0%, #0F172A 100%);
    color: white; padding: 12px 20px; border-radius: 10px;
    font-weight: 700; z-index: 300; font-size: 14px;
    box-shadow: 0 10px 30px rgba(0,0,0,0.4);
    animation: toastIn 0.2s ease-out;
  `;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

// ============================================================
// 积分榜
// ============================================================
btnShowLeaderboard.addEventListener("click", () => {
  renderLeaderboard();
  leaderboardOverlay.style.display = "flex";
});
btnCloseLeaderboard.addEventListener("click", () => {
  leaderboardOverlay.style.display = "none";
});
leaderboardOverlay.addEventListener("click", (e) => {
  if (e.target === leaderboardOverlay) leaderboardOverlay.style.display = "none";
});

function renderLeaderboard() {
  if (!myRoom) return;
  leaderboardTbody.innerHTML = "";
  // 按当前筹码降序
  const sorted = [...myRoom.players].sort((a, b) => (b.stack || 0) - (a.stack || 0));
  for (const p of sorted) {
    const net = (p.stack || 0) - (p.totalBuyIn || 0);
    const tr = document.createElement("tr");
    if (p.id === myPlayerId) tr.classList.add("self");
    tr.innerHTML = `
      <td>${escapeHtml(p.name)}${p.id === myRoom.host ? " 👑" : ""}</td>
      <td>$${p.stack || 0}</td>
      <td>$${p.totalBuyIn || 0}</td>
      <td class="${net > 0 ? "net-positive" : net < 0 ? "net-negative" : ""}">${net >= 0 ? "+" : ""}$${net}</td>
    `;
    leaderboardTbody.appendChild(tr);
  }
}

// ============================================================
// 聊天
// ============================================================
chatHandle.addEventListener("click", () => {
  chatPanel.classList.toggle("collapsed");
  if (!chatPanel.classList.contains("collapsed")) {
    chatUnread = 0;
    chatUnreadEl.style.display = "none";
    chatInput.focus();
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }
});

function sendChat() {
  const text = chatInput.value.trim();
  if (!text) return;
  socket.emit("chat:send", { text }, (resp) => {
    if (resp?.ok) chatInput.value = "";
  });
}
btnChatSend.addEventListener("click", sendChat);
chatInput.addEventListener("keydown", (e) => { if (e.key === "Enter") sendChat(); });

socket.on("chat:history", ({ messages }) => {
  chatMessagesEl.innerHTML = "";
  for (const m of messages) appendChatMessage(m, false);
});
socket.on("chat:message", (m) => { appendChatMessage(m, true); });

function appendChatMessage(m, animate) {
  const div = document.createElement("div");
  div.className = "chat-msg";
  if (m.name && myRoom?.players?.some((p) => p.id === myPlayerId && p.name === m.name)) {
    div.classList.add("self");
  }
  div.innerHTML = `<span class="from">${escapeHtml(m.name)}:</span><span>${escapeHtml(m.text)}</span>`;
  chatMessagesEl.appendChild(div);
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  if (chatPanel.classList.contains("collapsed") && animate) {
    chatUnread++;
    chatUnreadEl.textContent = chatUnread;
    chatUnreadEl.style.display = "inline-block";
  }
}

// ============================================================
// 表情包
// ============================================================
btnEmojiToggle.addEventListener("click", (e) => {
  e.stopPropagation();
  emojiPicker.classList.toggle("open");
});
document.addEventListener("click", (e) => {
  if (!emojiPicker.contains(e.target) && e.target !== btnEmojiToggle) {
    emojiPicker.classList.remove("open");
  }
});
emojiPicker.addEventListener("click", (e) => {
  const btn = e.target.closest(".emoji-pick");
  if (!btn) return;
  const em = btn.dataset.em;
  socket.emit("emoji:send", { emoji: em }, () => {});
  emojiPicker.classList.remove("open");
});

socket.on("emoji:from", ({ playerId, name, emoji }) => {
  spawnEmojiBurst(playerId, emoji);
});

function spawnEmojiBurst(playerId, emoji) {
  let rect = null;
  if (playerId === myPlayerId) {
    const mySeat = document.querySelector(".my-seat");
    if (mySeat) rect = mySeat.getBoundingClientRect();
  } else {
    const seat = document.querySelector(`.opponent-seat[data-pid="${playerId}"]`);
    if (seat) rect = seat.getBoundingClientRect();
  }
  if (!rect) {
    rect = { left: window.innerWidth / 2 - 24, top: 200, width: 48, height: 48 };
  }
  const el = document.createElement("div");
  el.className = "emoji-burst";
  el.textContent = emoji;
  el.style.left = `${rect.left + rect.width / 2}px`;
  el.style.top = `${rect.top}px`;
  emojiStream.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

// ============================================================
// 大牌型炸特效（royal flush / straight flush / four of a kind / full house）
// ============================================================
const EPIC_HANDS = {
  10: { cls: "royal-flush",     title: "ROYAL FLUSH",     sub: "皇 家 同 花 顺" },
  9:  { cls: "straight-flush",  title: "STRAIGHT FLUSH",  sub: "同 花 顺" },
  8:  { cls: "four-of-kind",    title: "FOUR OF A KIND",  sub: "四 条" },
  7:  { cls: "full-house",      title: "FULL HOUSE",      sub: "葫 芦" },
  6:  { cls: "flush",           title: "FLUSH",           sub: "同 花" },
  5:  { cls: "straight",        title: "STRAIGHT",        sub: "顺 子" },
};

function triggerEpicHandEffect(rank) {
  const info = EPIC_HANDS[rank];
  if (!info) return;
  const overlay = document.createElement("div");
  overlay.className = `epic-overlay ${info.cls}`;
  overlay.innerHTML = `
    <div class="epic-title">${info.title}</div>
    <div class="epic-sub">${info.sub}</div>
  `;
  // 皇家同花顺额外加 32 个闪粒子
  if (rank === 10) {
    for (let i = 0; i < 32; i++) {
      const sp = document.createElement("div");
      sp.className = "epic-sparkle";
      sp.style.left = `${Math.random() * 100}%`;
      sp.style.top = `${Math.random() * 100}%`;
      sp.style.setProperty("--dx", `${(Math.random() - 0.5) * 200}px`);
      sp.style.setProperty("--dy", `${(Math.random() - 0.5) * 200}px`);
      sp.style.animationDelay = `${Math.random() * 0.8}s`;
      overlay.appendChild(sp);
    }
  }
  document.body.appendChild(overlay);
  setTimeout(() => overlay.remove(), rank === 10 ? 2800 : rank >= 8 ? 2400 : 2000);
  // 不同档次配不同音效
  if (rank >= 9) {
    playBoomSound();
    setTimeout(() => playWinChord(), 300);
  } else if (rank >= 7) {
    playWinChord();
  }
}

// ============================================================
// BGM
// ============================================================
let bgmAvailable = false;
const savedVol = parseFloat(localStorage.getItem("bgmVol")) || 30;
bgmVol.value = savedVol;
bgmAudio.volume = savedVol / 100;

bgmAudio.addEventListener("canplay", () => {
  if (!bgmAvailable) {
    bgmAvailable = true;
    bgmStatus.textContent = "✓ lounge.mp3";
    btnBgmPlay.disabled = false;
  }
});
bgmAudio.addEventListener("error", () => {
  bgmAvailable = false;
  bgmStatus.textContent = "未找到 lounge.mp3";
  btnBgmPlay.disabled = true;
});

bgmToggle.addEventListener("click", () => {
  bgmControl.classList.toggle("collapsed");
});
// 点 panel 外面收回
document.addEventListener("click", (e) => {
  if (!bgmControl.contains(e.target)) {
    bgmControl.classList.add("collapsed");
  }
});

btnBgmPlay.addEventListener("click", async () => {
  if (!bgmAvailable) return;
  try {
    await bgmAudio.play();
    btnBgmPlay.style.display = "none";
    btnBgmPause.style.display = "inline-block";
    bgmToggle.classList.add("playing");
  } catch (e) {
    alert("播放失败：" + e.message);
  }
});
btnBgmPause.addEventListener("click", () => {
  bgmAudio.pause();
  btnBgmPlay.style.display = "inline-block";
  btnBgmPause.style.display = "none";
  bgmToggle.classList.remove("playing");
});
bgmVol.addEventListener("input", () => {
  const v = Number(bgmVol.value);
  bgmAudio.volume = v / 100;
  localStorage.setItem("bgmVol", String(v));
});

// ============================================================
// 工具
// ============================================================
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

// 注入 toast 动画
const style = document.createElement("style");
style.textContent = `@keyframes toastIn { from { opacity: 0; transform: translateX(-50%) translateY(-12px); } to { opacity: 1; transform: translateX(-50%) translateY(0); } }`;
document.head.appendChild(style);

socket.on("connect", () => {
  console.log("[socket] connected", socket.id, "playerId:", myPlayerId);
  // 只要本会话加入过房间（sessionStorage 有记录），每次 socket 连上就重新接入
  // 不再用 !myRoom 判断——息屏后页面没刷新但 socket 换了 id，必须重新关联
  if (activeRoomCode && activeName) {
    socket.emit("room:join", { name: activeName, code: activeRoomCode, playerId: myPlayerId }, (resp) => {
      if (resp?.ok) {
        if (resp.playerId) myPlayerId = resp.playerId;
        myRoom = resp.room;
        if (resp.resumed) console.log("[resume] 已重新接入房间", activeRoomCode);
        routeScreen(resp.room);
      } else {
        // 房间不存在了（比如已解散）→ 清除并回大厅
        clearResumeState();
      }
    });
  }
});

// 清除旧版本残留的 lastRoom（自动重连用过）
localStorage.removeItem("lastRoom");

// 大厅打开时，自动填上次的房间号（不自动加入，只填表方便重输）
{
  const hintRoom = localStorage.getItem("hintRoom");
  if (hintRoom && inputCode) inputCode.value = hintRoom;
}
socket.on("disconnect", () => console.log("[socket] disconnected"));
