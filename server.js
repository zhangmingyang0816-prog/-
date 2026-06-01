/**
 * 整点 · 多人在线游戏服务器
 * 仅用于朋友间网页版测试。纯虚拟筹码。
 *
 * 玩家身份：
 *  - 客户端 localStorage 持久化一个 playerId
 *  - 服务器用 playerId 作为玩家在房间和游戏中的唯一身份
 *  - socketId 单独记录用于消息路由；断线后置 null，重连时更新
 */

const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");
const game = require("./game");
const zjh = require("./game-zhajinhua");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
app.use(express.static(path.join(__dirname, "public")));

const DEFAULT_CONFIG = {
  gameType: "holdem",   // "holdem" | "zhajinhua"
  buyIn: 1000,
  smallBlind: 10,
  bigBlind: 20,
  handsPerRound: 30,
};
const ZJH_STREAK_SHOUT_AT = 3;   // 连输几把起哄罚酒
const ZJH_STREAK_PENALTY = 1;    // 连输罚酒口数
const ZJH_PUBLIC_LIMIT = 30;     // 公屏最多保留条数
const ZJH_REDRAW_PENALTY = 4;    // 庄家嫌牌小换牌，自罚 1 杯（4 口）
const ZJH_NEXT_ROUND_DELAY_MS = 6000;
const MAX_PLAYERS = 12;
const ACTION_TIMEOUT_MS = 60_000;
const SHOWDOWN_DELAY_MS = 7000;
const HAND_END_DELAY_MS = 4000;
const CHAT_HISTORY_LIMIT = 50;
const OFFLINE_CLEANUP_MS = 10 * 60 * 1000;  // 离线超过 10 分钟才彻底踢出

const rooms = new Map();

function makeRoomCode() {
  const charset = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) code += charset[Math.floor(Math.random() * charset.length)];
  return code;
}
function makePlayerId() {
  return "p_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
function findRoomByCode(code) {
  return rooms.get((code || "").toUpperCase());
}
function findRoomBySocket(socketId) {
  for (const room of rooms.values()) {
    if (room.players.some((p) => p.socketId === socketId)) return room;
  }
  return null;
}
function findPlayerBySocket(room, socketId) {
  return room.players.find((p) => p.socketId === socketId);
}
function findPlayerById(room, playerId) {
  return room.players.find((p) => p.id === playerId);
}
function emitToPlayer(room, playerId, event, data) {
  const p = findPlayerById(room, playerId);
  if (p?.socketId && p?.online) {
    io.to(p.socketId).emit(event, data);
  }
}

function publicRoomState(room, viewerId = null) {
  let gameState = null;
  if (room.game) {
    if (room.config?.gameType === "zhajinhua") {
      gameState = zjh.getPublicState(room.game, viewerId);
    } else {
      gameState = game.getPublicState(room.game);
    }
  }
  return {
    code: room.code,
    host: room.host,
    phase: room.phase,
    config: room.config,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      stack: p.stack,
      totalBuyIn: p.totalBuyIn || 0,
      net: (p.stack || 0) - (p.totalBuyIn || 0),
      online: !!p.online,
      sittingOut: !!p.sittingOut,
    })),
    game: gameState,
    handNumber: room.handNumber || 0,
    handInRound: room.handInRound || 0,
    roundNumber: room.roundNumber || 0,
    handsPerRound: room.config?.handsPerRound || 30,
    actionDeadline: room.actionDeadline || 0,
    rebuyRequests: room.rebuyRequests || [],
    gameWinner: room.gameWinner || null,
    roundWinners: room.roundWinners || null,
    zjhDrinkTally: room.zjhDrinkTally || {},
    zjhShout: room.zjhShout || null,
    zjhPublicMsgs: room.zjhPublicMsgs || [],
    zjhTitleFlash: room.zjhTitleFlash || null,
  };
}

// 房间状态广播（炸金花需要按玩家分别推，因为牌的可见性不同）
function broadcastRoomState(room) {
  if (room.config?.gameType === "zhajinhua" && room.game) {
    for (const p of room.players) {
      if (p.online && p.socketId) {
        io.to(p.socketId).emit("room:update", publicRoomState(room, p.id));
      }
    }
  } else {
    io.to(room.code).emit("room:update", publicRoomState(room));
  }
}

function pushPrivateCards(room, playerId) {
  if (!room.game) return;
  const cards = game.getPrivateCards(room.game, playerId);
  emitToPlayer(room, playerId, "game:your-cards", { cards });
}

// ============================================================
// 倒计时
// ============================================================
function clearActionTimer(room) {
  if (room._timerHandle) clearTimeout(room._timerHandle);
  room._timerHandle = null;
  room.actionDeadline = 0;
}
function setActionTimer(room) {
  clearActionTimer(room);
  if (!room.game || room.game.phase === "hand-end" || room.game.phase === "showdown") return;
  const curIdx = room.game.currentPlayerIdx;
  if (curIdx < 0) return;
  const cur = room.game.players[curIdx];
  if (!cur || cur.folded || cur.allIn) return;
  room.actionDeadline = Date.now() + ACTION_TIMEOUT_MS;
  const expectedId = cur.id;

  room._timerHandle = setTimeout(() => {
    if (!rooms.has(room.code) || !room.game) return;
    const stillCurIdx = room.game.currentPlayerIdx;
    if (stillCurIdx < 0) return;
    const stillCur = room.game.players[stillCurIdx];
    if (!stillCur || stillCur.id !== expectedId) return;
    if (stillCur.folded || stillCur.allIn) return;

    console.log(`[timeout] ${stillCur.name} 超时，自动弃牌`);
    const r = game.applyAction(room.game, stillCur.id, "fold");
    if (r.ok) {
      syncStacksFromGame(room);
      broadcastRoomState(room);
      if (room.game.phase === "hand-end") {
        clearActionTimer(room);
        scheduleNextHand(room);
      } else {
        setActionTimer(room);
      }
    }
  }, ACTION_TIMEOUT_MS);
}

// ============================================================
// 牌局
// ============================================================
function startNewHand(room, rebuyRetry = 0) {
  // 是否到了本轮的 30 手
  if (room.handInRound >= room.config.handsPerRound) {
    endRound(room);
    return;
  }
  // sittingOut 玩家不参与（包括中途加入但等下一轮的）
  const seated = room.players
    .map((p) => ({ id: p.id, name: p.name, seatIdx: 0, stack: p.stack, sittingOut: !!p.sittingOut }))
    .filter((p) => p.stack > 0 && !p.sittingOut);

  if (seated.length < 2) {
    if (room.rebuyRequests?.length > 0 && rebuyRetry < 12) {
      broadcastRoomState(room);
      setTimeout(() => {
        if (rooms.has(room.code) && room.phase === "playing") startNewHand(room, rebuyRetry + 1);
      }, 5000);
      return;
    }
    endGame(room);
    return;
  }
  // 上一手是 sitting-out 的人，下一手转 normal（之后开始参与）
  for (const p of room.players) {
    if (p.sittingOut && p.stack > 0) p.sittingOut = false;
  }

  room.dealerIdx = (room.dealerIdx + 1) % room.players.length;
  let attempts = 0;
  while (room.players[room.dealerIdx].stack === 0 && attempts < room.players.length) {
    room.dealerIdx = (room.dealerIdx + 1) % room.players.length;
    attempts++;
  }
  const dealerInSeated = seated.findIndex((p) => p.id === room.players[room.dealerIdx].id);

  room.handNumber += 1;
  room.handInRound += 1;
  room.game = game.createHand(seated, dealerInSeated, room.config.smallBlind, room.config.bigBlind);

  for (const p of room.game.players) pushPrivateCards(room, p.id);

  if (room.game.phase === "hand-end" || room.game.phase === "showdown") {
    syncStacksFromGame(room);
    clearActionTimer(room);
    broadcastRoomState(room);
    scheduleNextHand(room);
    return;
  }
  setActionTimer(room);
  broadcastRoomState(room);
}

function syncStacksFromGame(room) {
  if (!room.game) return;
  for (const gp of room.game.players) {
    const p = findPlayerById(room, gp.id);
    if (p) p.stack = gp.stack;
  }
}

function scheduleNextHand(room) {
  const delay = room.game?.winners ? SHOWDOWN_DELAY_MS : HAND_END_DELAY_MS;
  setTimeout(() => {
    if (!rooms.has(room.code) || room.phase !== "playing") return;
    startNewHand(room);
  }, delay);
}

function endGame(room) {
  clearActionTimer(room);
  const winner = room.players.reduce((a, b) => (a.stack >= b.stack ? a : b));
  room.phase = "game-end";
  room.game = null;
  room.gameWinner = winner.id;
  broadcastRoomState(room);
}

function endRound(room) {
  clearActionTimer(room);
  room.phase = "round-end";
  room.game = null;
  // 本轮排名
  const sorted = [...room.players]
    .filter((p) => p.totalBuyIn > 0)
    .map((p) => ({
      id: p.id,
      name: p.name,
      stack: p.stack,
      totalBuyIn: p.totalBuyIn,
      net: p.stack - p.totalBuyIn,
    }))
    .sort((a, b) => b.net - a.net);
  room.roundWinners = sorted;
  broadcastRoomState(room);
  console.log(`[round:end] ${room.code} 第 ${room.roundNumber} 轮结束`);
}

function startGame(room) {
  for (const p of room.players) {
    p.stack = room.config.buyIn;
    p.totalBuyIn = room.config.buyIn;
    p.sittingOut = false;
  }
  room.phase = "playing";
  room.handNumber = 0;
  room.handInRound = 0;
  room.roundNumber = 1;
  room.dealerIdx = -1;
  room.chatLog = [];
  room.rebuyRequests = [];
  room.roundWinners = null;
  room.zjhDrinkTally = {};   // 今晚喝酒榜（整局累计）
  room.zjhLoseStreak = {};   // 连输把数追踪
  room.zjhShout = null;
  room.zjhPublicMsgs = [];   // 公屏系统播报
  room.pendingEvent = false; // 连输 3 次 → 下一手触发随机事件
  room.zjhDealerDrinks = {}; // 各玩家「坐庄期间」累计喝酒（口）
  room.zjhWineGod = {};      // 已解锁酒神的玩家
  room.zjhTitleFlash = null; // 即时称号（换牌称号 / 酒神）

  if (room.config.gameType === "zhajinhua") {
    startZjhDealer(room, 0);
  } else {
    startNewHand(room);
  }
}

// ============================================================
// 炸金花：庄家任期管理
// ============================================================
function startZjhDealer(room, dealerSeatIdx) {
  // dealerSeatIdx 在 players 数组的位置
  const seated = room.players.map((p) => ({
    id: p.id, name: p.name, stack: p.stack,
  }));
  room.game = zjh.createGame(seated, dealerSeatIdx);
  room.zjhDealerIdx = dealerSeatIdx;
  room.zjhDealersDone = room.zjhDealersDone || [];
  zjh.dealRound(room.game);
  maybeTriggerStreakEvent(room);   // 上一手有人连输3次 → 这手触发随机事件
  // 同步 stack 回 room.players（dealRound 不改 stack）
  syncZjhStacks(room);
  broadcastRoomState(room);
}

function syncZjhStacks(room) {
  if (!room.game) return;
  for (const gp of room.game.players) {
    const p = findPlayerById(room, gp.id);
    if (p) p.stack = gp.stack;
  }
}

// 口/杯换算（4 口 = 1 杯）
function fmtDrinksServer(n) {
  n = Math.max(0, Math.floor(n || 0));
  const cups = Math.floor(n / 4), g = n % 4;
  if (cups > 0 && g > 0) return `${cups}杯${g}口`;
  if (cups > 0) return `${cups}杯`;
  return `${g}口`;
}

// 押满一杯（4 口）时的挑衅起哄台词（随公屏统一配音念出）
const ZJH_BIG_BET_TAUNTS = [
  "我很大哦，你敢开吗",
  "我这把贼大，谁敢开",
  "不服来开我啊",
  "开不开？怂了就乖乖喝",
  "闭着眼都比你大，开吗",
  "就问你怕不怕",
];

// 往公屏推一条系统播报
function pushZjhPublic(room, text) {
  room.zjhPublicMsgs = room.zjhPublicMsgs || [];
  room.zjhPublicMsgs.push({ seq: `${Date.now()}_${Math.random().toString(36).slice(2)}`, text, ts: Date.now() });
  if (room.zjhPublicMsgs.length > ZJH_PUBLIC_LIMIT) room.zjhPublicMsgs = room.zjhPublicMsgs.slice(-ZJH_PUBLIC_LIMIT);
}

// 随机事件 → 公屏
const ZJH_EVENT_PUBLIC = {
  cheers: () => "🍻 全场干杯！所有人干 1 口",
  chosen: (ev) => `👉 天选之子 ${ev.targetName}，干 2 口！`,
  truth: (ev) => `💋 ${ev.targetName} 真心话大冒险：回答 or 干 3 口`,
  double: () => "✖️2 天降双倍！本手喝酒量翻倍",
};
function pushZjhEventPublic(room) {
  const ev = room.game?.event;
  if (!ev) return;
  const f = ZJH_EVENT_PUBLIC[ev.type];
  if (f) pushZjhPublic(room, f(ev));
}

// 上一手有人连输 3 次 → 这一手开局触发一个随机事件
function maybeTriggerStreakEvent(room) {
  if (!room.pendingEvent || !room.game) return;
  room.pendingEvent = false;
  zjh.forceRollEvent(room.game);
  pushZjhEventPublic(room);
}

// 称号 → 公屏（偷鸡大王 / 抓鸡哥）
function pushZjhTitles(room) {
  const titles = room.game?.lastResults?.titles || [];
  for (const t of titles) {
    const icon = t.title === "偷鸡大王" ? "🐔" : "🦅";
    pushZjhPublic(room, `${icon} ${t.playerName} 荣获「${t.title}」！`);
  }
}

// 闲家一表态就在公屏即时报输赢（不报牌型，牌型留到结算才揭晓）
function pushZjhResponseResult(room, r) {
  if (!r) return;
  let msg = "";
  if (r.type === "fold") msg = `🙇 ${r.playerName} 服了（认输）`;
  else if (r.type === "player-win") msg = `💪 ${r.playerName} 不服，赢了庄家！`;
  else if (r.type === "dealer-win") msg = `😈 ${r.playerName} 不服，输了！`;
  else if (r.type === "tie") msg = `🤝 ${r.playerName} 不服，平局算庄赢、输了`;
  if (msg) pushZjhPublic(room, msg);
}

const ZJH_TITLE_ICON = {
  "胆小鬼": "😱", "细狗，能不能喝啊": "🐕", "算了你别做庄了": "🙅", "酒神": "🍷",
  "偷鸡大王": "🐔", "抓鸡哥": "🦅",
};
// 即时称号 → 下发(前端配音) + 公屏
function flashZjhTitles(room, list) {
  if (!list || !list.length) return;
  room.zjhTitleFlash = { seq: `${Date.now()}_${Math.random().toString(36).slice(2)}`, titles: list };
  for (const t of list) {
    const icon = ZJH_TITLE_ICON[t.title] || "🏅";
    pushZjhPublic(room, `${icon} ${t.playerName} 获得「${t.title}」！`);
  }
}
// 坐庄累计喝满 10 杯(40 口) → 酒神(每人解锁一次)
function checkWineGod(room, list) {
  room.zjhWineGod = room.zjhWineGod || {};
  for (const [pid, n] of Object.entries(room.zjhDealerDrinks || {})) {
    if (n >= 40 && !room.zjhWineGod[pid]) {
      room.zjhWineGod[pid] = true;
      const p = findPlayerById(room, pid);
      if (p) list.push({ playerName: p.name, title: "酒神" });
    }
  }
}

// 本手结算摘要 → 公屏
function pushZjhRoundSummary(room) {
  const g = room.game;
  if (!g?.lastResults) return;
  const r = g.lastResults;
  const dealerName = r.dealerName;
  if (r.dealerSurrendered) {
    pushZjhPublic(room, `🏳️ 庄家 ${dealerName} 投降，自罚 ${fmtDrinksServer(r.dealerSelfDrinks)}`);
    return;
  }
  // 聚合本手每人喝量
  const drinkMap = {};
  const add = (name, n) => { if (name && n > 0) drinkMap[name] = (drinkMap[name] || 0) + n; };
  for (const x of r.results || []) {
    if (!x.drinks) continue;
    if (x.drinker === "player") add(x.playerName, x.drinks);
    else if (x.drinker === "dealer") add(dealerName, x.drinks);
    else if (x.drinker === "both") { add(x.playerName, x.drinks); add(dealerName, x.drinks); }
  }
  const parts = Object.entries(drinkMap).sort((a, b) => b[1] - a[1]);
  if (parts.length === 0) return;   // 全留/没人喝，不刷屏
  const dbl = r.doubleDrinks ? "✖️2 " : "";
  pushZjhPublic(room, `🍺 ${dbl}${parts.map(([n, d]) => `${n} ${fmtDrinksServer(d)}`).join("、")}`);
}

// 把本手结算的喝酒量累加到「今晚喝酒榜」（每次结算只调一次）
function accumulateZjhDrinks(room) {
  const g = room.game;
  if (!g?.lastResults) return;
  room.zjhDrinkTally = room.zjhDrinkTally || {};
  room.zjhDealerDrinks = room.zjhDealerDrinks || {};
  const dealerId = g.players[g.dealerIdx]?.id;
  const add = (pid, n) => { if (pid && n > 0) room.zjhDrinkTally[pid] = (room.zjhDrinkTally[pid] || 0) + n; };
  const addDealer = (n) => { if (dealerId && n > 0) room.zjhDealerDrinks[dealerId] = (room.zjhDealerDrinks[dealerId] || 0) + n; };
  if (g.lastResults.dealerSelfDrinks) { add(dealerId, g.lastResults.dealerSelfDrinks); addDealer(g.lastResults.dealerSelfDrinks); }
  for (const r of g.lastResults.results || []) {
    if (!r.drinks) continue;
    if (r.drinker === "player") add(r.playerId, r.drinks);
    else if (r.drinker === "dealer") { add(dealerId, r.drinks); addDealer(r.drinks); }
    else if (r.drinker === "both") { add(r.playerId, r.drinks); add(dealerId, r.drinks); addDealer(r.drinks); }
  }
}

// 连输起哄：追踪闲家连输把数，连输 N 把 → 罚酒 + 全屏起哄
function handleZjhStreak(room) {
  const g = room.game;
  if (!g?.lastResults) { room.zjhShout = null; return; }
  room.zjhLoseStreak = room.zjhLoseStreak || {};
  const shouters = [];
  for (const r of g.lastResults.results || []) {
    const pid = r.playerId;
    if (r.type === "dealer-win" || r.type === "fold" || r.type === "tie") {
      // 平局算庄家赢 → 闲家也算输，计连输
      room.zjhLoseStreak[pid] = (room.zjhLoseStreak[pid] || 0) + 1;
      if (room.zjhLoseStreak[pid] >= ZJH_STREAK_SHOUT_AT) {
        shouters.push({ name: r.playerName, streak: room.zjhLoseStreak[pid] });
        room.zjhDrinkTally = room.zjhDrinkTally || {};
        room.zjhDrinkTally[pid] = (room.zjhDrinkTally[pid] || 0) + ZJH_STREAK_PENALTY;
      }
    } else if (r.type === "player-win") {
      room.zjhLoseStreak[pid] = 0;   // 赢了清零
    }
    // kept：连输计数不变
  }
  room.zjhShout = shouters.length > 0
    ? { seq: `${Date.now()}_${Math.random().toString(36).slice(2)}`, penalty: ZJH_STREAK_PENALTY, players: shouters }
    : null;
  // 连输惩罚也打到公屏，让所有人都看到
  if (shouters.length > 0) {
    const names = shouters.map((s) => `${s.name}(连输${s.streak})`).join("、");
    pushZjhPublic(room, `😈 ${names} 手气太背，罚酒 ${fmtDrinksServer(ZJH_STREAK_PENALTY)}！`);
    room.pendingEvent = true;   // 连输 3 次 → 下一手触发随机事件
  }
}

function scheduleZjhNextRound(room) {
  setTimeout(() => {
    if (!rooms.has(room.code) || room.phase !== "playing") return;
    if (!room.game) return;
    const result = zjh.startNextRound(room.game);
    if (result.dealerDone) {
      // 庄家任期结束
      room.zjhDealersDone.push(room.zjhDealerIdx);
      // 找下家
      const next = (room.zjhDealerIdx + 1) % room.players.length;
      if (room.zjhDealersDone.length >= room.players.length) {
        // 全员当过庄 → 游戏结束
        endGame(room);
        return;
      }
      // 还有人没当过庄 → 找还没当过的下家
      let nextSeat = next;
      let safety = 0;
      while (room.zjhDealersDone.includes(nextSeat) && safety < room.players.length) {
        nextSeat = (nextSeat + 1) % room.players.length;
        safety++;
      }
      startZjhDealer(room, nextSeat);
    } else {
      syncZjhStacks(room);
      maybeTriggerStreakEvent(room);   // 上一手有人连输3次 → 这手触发随机事件
      broadcastRoomState(room);
    }
  }, ZJH_NEXT_ROUND_DELAY_MS);
}

function startNextRound(room) {
  // 不重置筹码，继续打
  room.handInRound = 0;
  room.roundNumber += 1;
  room.roundWinners = null;
  room.phase = "playing";
  for (const p of room.players) {
    if (p.stack > 0) p.sittingOut = false;
  }
  startNewHand(room);
}

// ============================================================
// 周期清理：长期离线的玩家踢出
// ============================================================
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of [...rooms.entries()]) {
    const before = room.players.length;
    room.players = room.players.filter((p) => p.online || (now - (p.disconnectedAt || 0)) < OFFLINE_CLEANUP_MS);
    if (room.players.length === 0) {
      clearActionTimer(room);
      rooms.delete(code);
      console.log(`[cleanup] 关闭空房间 ${code}`);
      continue;
    }
    if (room.players.length !== before) {
      if (!room.players.find((p) => p.id === room.host)) {
        const newHost = room.players.find((p) => p.online) || room.players[0];
        if (newHost) room.host = newHost.id;
      }
      broadcastRoomState(room);
    }
  }
}, 60_000);

// ============================================================
// Socket 事件
// ============================================================
io.on("connection", (socket) => {
  console.log(`[connect] ${socket.id}`);

  socket.on("room:create", ({ name, playerId }, ack) => {
    name = (name || "").trim().slice(0, 12) || "玩家";
    const pid = playerId || makePlayerId();
    let code;
    do { code = makeRoomCode(); } while (rooms.has(code));

    const room = {
      code,
      host: pid,
      players: [{
        id: pid, socketId: socket.id, name,
        stack: DEFAULT_CONFIG.buyIn, totalBuyIn: 0,
        online: true, disconnectedAt: 0,
      }],
      phase: "lobby",
      game: null,
      handNumber: 0,
      dealerIdx: -1,
      gameWinner: null,
      config: { ...DEFAULT_CONFIG },
      chatLog: [],
      rebuyRequests: [],
      actionDeadline: 0,
      _timerHandle: null,
    };
    rooms.set(code, room);
    socket.join(code);
    ack?.({ ok: true, playerId: pid, room: publicRoomState(room) });
    io.to(code).emit("room:update", publicRoomState(room));
    console.log(`[room:create] ${code} by ${name} (${pid})`);
  });

  socket.on("room:join", ({ name, code, playerId }, ack) => {
    name = (name || "").trim().slice(0, 12) || "玩家";
    const room = findRoomByCode(code);
    if (!room) return ack?.({ ok: false, error: "房间不存在" });

    // 重连？检查 playerId 是否已经在房间内
    if (playerId) {
      const existing = findPlayerById(room, playerId);
      if (existing) {
        // 碰撞保护：仅当旧连接「真的还活着」才算碰撞（同浏览器多标签）
        // 息屏快速重连时旧 socket 已死但 online 标记可能还没更新 → 当重连处理
        let oldAlive = false;
        if (existing.online && existing.socketId && existing.socketId !== socket.id) {
          const oldSock = io.sockets.sockets.get(existing.socketId);
          oldAlive = !!(oldSock && oldSock.connected);
        }
        if (oldAlive) {
          console.log(`[room:join] playerId 碰撞 (${playerId} 旧连接仍活)，分配新身份`);
          playerId = null;  // 落到下面的新建逻辑
        } else {
          // 真正的重连
          existing.socketId = socket.id;
          existing.online = true;
          existing.disconnectedAt = 0;
          if (name) existing.name = name;
          socket.join(room.code);
          ack?.({ ok: true, playerId, resumed: true, room: publicRoomState(room, playerId) });
          broadcastRoomState(room);
          socket.emit("chat:history", { messages: room.chatLog });
          if (room.game) pushPrivateCards(room, playerId);
          console.log(`[room:resume] ${name} (${playerId}) -> ${room.code}`);
          return;
        }
      }
    }

    // 新加入
    if (room.players.length >= MAX_PLAYERS) return ack?.({ ok: false, error: `房间已满（最多 ${MAX_PLAYERS} 人）` });

    const pid = playerId || makePlayerId();
    const midGame = room.phase === "playing" || room.phase === "round-end";
    room.players.push({
      id: pid, socketId: socket.id, name,
      stack: midGame ? room.config.buyIn : room.config.buyIn,
      totalBuyIn: midGame ? room.config.buyIn : 0,
      online: true, disconnectedAt: 0,
      sittingOut: midGame,  // 中途加入的人本手不参与，下一手开始
    });
    socket.join(room.code);
    ack?.({ ok: true, playerId: pid, room: publicRoomState(room) });
    broadcastRoomState(room);
    socket.emit("chat:history", { messages: room.chatLog });
    console.log(`[room:join] ${name} (${pid}) -> ${room.code}`);
  });

  // 配置
  socket.on("room:config", (cfg, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me || room.host !== me.id) return ack?.({ ok: false, error: "只有房主能改配置" });
    if (room.phase !== "lobby") return ack?.({ ok: false, error: "游戏中不能改配置" });

    const gameType = (cfg.gameType === "zhajinhua") ? "zhajinhua" : "holdem";
    // 炸金花纯喝酒计分，不再用筹码（buyIn 仅德州有意义）
    const buyIn = Math.max(100, Math.min(1_000_000, Math.floor(Number(cfg.buyIn) || 0)));
    const smallBlind = Math.max(1, Math.min(buyIn / 2, Math.floor(Number(cfg.smallBlind) || 0)));
    const bigBlind = Math.max(smallBlind + 1, Math.min(buyIn, Math.floor(Number(cfg.bigBlind) || 0)));

    room.config = { gameType, buyIn, smallBlind, bigBlind, handsPerRound: room.config?.handsPerRound || 30 };
    for (const p of room.players) p.stack = buyIn;
    ack?.({ ok: true });
    broadcastRoomState(room);
  });

  // 房主解散房间：通知所有人 → 关闭房间
  socket.on("room:dissolve", (_, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me || room.host !== me.id) return ack?.({ ok: false, error: "只有房主能解散房间" });
    clearActionTimer(room);
    io.to(room.code).emit("room:dissolved", { by: me.name });
    rooms.delete(room.code);
    ack?.({ ok: true });
    console.log(`[room:dissolve] ${room.code} by ${me.name}`);
  });

  socket.on("game:start", (_, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me || room.host !== me.id) return ack?.({ ok: false, error: "只有房主能开始" });
    if (room.phase !== "lobby") return ack?.({ ok: false, error: "游戏已经开始" });
    if (room.players.length < 2) return ack?.({ ok: false, error: "至少要 2 人才能玩" });

    startGame(room);
    ack?.({ ok: true });
    console.log(`[game:start] ${room.code}`);
  });

  socket.on("game:action", ({ action, raiseTo }, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me) return ack?.({ ok: false, error: "玩家不在" });
    if (room.phase !== "playing" || !room.game) return ack?.({ ok: false, error: "未在牌局中" });

    const result = game.applyAction(room.game, me.id, action, raiseTo);
    if (!result.ok) return ack?.(result);

    syncStacksFromGame(room);
    ack?.({ ok: true });

    if (room.game.phase === "hand-end") {
      clearActionTimer(room);
      broadcastRoomState(room);
      scheduleNextHand(room);
    } else {
      setActionTimer(room);
      broadcastRoomState(room);
    }
  });

  // 下一轮（30 局结束后房主点）
  socket.on("round:next", (_, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me || room.host !== me.id) return ack?.({ ok: false, error: "只有房主能开下一轮" });
    if (room.phase !== "round-end") return ack?.({ ok: false, error: "现在不能开下一轮" });

    startNextRound(room);
    ack?.({ ok: true });
  });

  // 结束游戏（30 局结束后房主可选择结束）
  socket.on("round:finish", (_, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me || room.host !== me.id) return ack?.({ ok: false, error: "只有房主能结束" });
    endGame(room);
    ack?.({ ok: true });
  });

  // ============================================================
  // 炸金花动作
  // ============================================================
  socket.on("zjh:bet", ({ amount }, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    if (room.config.gameType !== "zhajinhua") return ack?.({ ok: false, error: "不在炸金花" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me) return ack?.({ ok: false, error: "玩家不在" });
    if (!room.game) return ack?.({ ok: false, error: "未在游戏中" });

    const r = zjh.applyBet(room.game, me.id, amount);
    if (!r.ok) return ack?.(r);
    syncZjhStacks(room);
    {
      const n = Math.floor(Number(amount));
      if (n >= 4) {
        // 押满一杯（4 口）→ 挑衅起哄台词，会随公屏统一配音念出来
        const taunt = ZJH_BIG_BET_TAUNTS[Math.floor(Math.random() * ZJH_BIG_BET_TAUNTS.length)];
        pushZjhPublic(room, `🔥 ${me.name} 押满一杯！「${taunt}」`);
      } else {
        pushZjhPublic(room, `🎲 ${me.name} 下注 ${n} 口`);
      }
    }
    ack?.({ ok: true });
    broadcastRoomState(room);
  });

  // 庄家嫌牌小，提前换牌（自罚 1 杯，只换庄家牌）
  socket.on("zjh:redraw", (_, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    if (room.config.gameType !== "zhajinhua") return ack?.({ ok: false, error: "不在炸金花" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me || !room.game) return ack?.({ ok: false, error: "未在游戏中" });
    const r = zjh.applyDealerRedraw(room.game, me.id);
    if (!r.ok) return ack?.(r);
    room.zjhDrinkTally = room.zjhDrinkTally || {};
    room.zjhDrinkTally[me.id] = (room.zjhDrinkTally[me.id] || 0) + ZJH_REDRAW_PENALTY;
    room.zjhDealerDrinks = room.zjhDealerDrinks || {};
    room.zjhDealerDrinks[me.id] = (room.zjhDealerDrinks[me.id] || 0) + ZJH_REDRAW_PENALTY;
    pushZjhPublic(room, `🔄 庄家 ${me.name} 嫌牌太小，换牌罚 ${fmtDrinksServer(ZJH_REDRAW_PENALTY)}`);
    // 换牌次数称号
    const flashList = [];
    if (r.count === 1) flashList.push({ playerName: me.name, title: "胆小鬼" });
    else if (r.count === 2) flashList.push({ playerName: me.name, title: "细狗，能不能喝啊" });
    else if (r.count >= 3) flashList.push({ playerName: me.name, title: "算了你别做庄了" });
    checkWineGod(room, flashList);   // 换牌罚酒也可能喝满 10 杯 → 酒神
    flashZjhTitles(room, flashList);
    ack?.({ ok: true });
    broadcastRoomState(room);
  });

  socket.on("zjh:dealer-keep", ({ keepIds }, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    if (room.config.gameType !== "zhajinhua") return ack?.({ ok: false, error: "不在炸金花" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me) return ack?.({ ok: false, error: "玩家不在" });
    if (!room.game) return ack?.({ ok: false, error: "未在游戏中" });

    const r = zjh.applyDealerKeep(room.game, me.id, keepIds || []);
    if (!r.ok) return ack?.(r);
    syncZjhStacks(room);
    if (room.game.phase === "round-end") { accumulateZjhDrinks(room); pushZjhRoundSummary(room); pushZjhTitles(room); handleZjhStreak(room); const _wg = []; checkWineGod(room, _wg); flashZjhTitles(room, _wg); }
    ack?.({ ok: true });
    broadcastRoomState(room);
    // 若庄家把人都留了 → 直接进结算 → 排下一轮
    if (room.game.phase === "round-end") {
      scheduleZjhNextRound(room);
    }
  });

  socket.on("zjh:surrender", (_, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    if (room.config.gameType !== "zhajinhua") return ack?.({ ok: false, error: "不在炸金花" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me || !room.game) return ack?.({ ok: false, error: "未在游戏中" });

    const r = zjh.applyDealerSurrender(room.game, me.id);
    if (!r.ok) return ack?.(r);
    syncZjhStacks(room);
    if (room.game.phase === "round-end") { accumulateZjhDrinks(room); pushZjhRoundSummary(room); pushZjhTitles(room); handleZjhStreak(room); const _wg = []; checkWineGod(room, _wg); flashZjhTitles(room, _wg); }
    ack?.({ ok: true });
    broadcastRoomState(room);
    if (room.game.phase === "round-end") scheduleZjhNextRound(room);
  });

  socket.on("zjh:respond", ({ response }, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    if (room.config.gameType !== "zhajinhua") return ack?.({ ok: false, error: "不在炸金花" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me) return ack?.({ ok: false, error: "玩家不在" });
    if (!room.game) return ack?.({ ok: false, error: "未在游戏中" });

    const r = zjh.applyResponse(room.game, me.id, response);
    if (!r.ok) return ack?.(r);
    syncZjhStacks(room);
    // 这家一表态，立刻在公屏报输赢（不含牌型，最后结算才揭晓牌）
    const lastRes = room.game.results && room.game.results[room.game.results.length - 1];
    pushZjhResponseResult(room, lastRes);
    if (room.game.phase === "round-end") { accumulateZjhDrinks(room); pushZjhRoundSummary(room); pushZjhTitles(room); handleZjhStreak(room); const _wg = []; checkWineGod(room, _wg); flashZjhTitles(room, _wg); }
    ack?.({ ok: true });
    broadcastRoomState(room);

    // 如果进入 round-end → 排下一轮
    if (room.game.phase === "round-end") {
      scheduleZjhNextRound(room);
    }
  });


  socket.on("game:restart", (_, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me || room.host !== me.id) return ack?.({ ok: false, error: "只有房主能重开" });
    if (room.phase !== "game-end") return ack?.({ ok: false, error: "现在不能重开" });

    clearActionTimer(room);
    room.phase = "lobby";
    room.game = null;
    room.handNumber = 0;
    room.handInRound = 0;
    room.roundNumber = 0;
    room.gameWinner = null;
    room.roundWinners = null;
    for (const p of room.players) {
      p.stack = room.config.buyIn;
      p.totalBuyIn = 0;
      p.sittingOut = false;
    }
    ack?.({ ok: true });
    broadcastRoomState(room);
  });

  // 补充积分
  socket.on("rebuy:request", ({ amount }, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me) return ack?.({ ok: false, error: "未找到玩家" });
    if (room.phase !== "playing") return ack?.({ ok: false, error: "未在游戏中" });
    if (me.stack > 0) return ack?.({ ok: false, error: "你还有筹码，不能补充" });

    const amt = Math.max(100, Math.min(1_000_000, Math.floor(Number(amount) || room.config.buyIn)));
    room.rebuyRequests = room.rebuyRequests.filter((r) => r.playerId !== me.id);
    room.rebuyRequests.push({
      id: Date.now() + Math.random(),
      playerId: me.id, playerName: me.name, amount: amt, ts: Date.now(),
    });
    ack?.({ ok: true });
    broadcastRoomState(room);
    emitToPlayer(room, room.host, "rebuy:incoming", { playerName: me.name, amount: amt });
    console.log(`[rebuy:request] ${me.name} 申请 $${amt} in ${room.code}`);
  });

  socket.on("rebuy:approve", ({ requestId }, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me || room.host !== me.id) return ack?.({ ok: false, error: "只有房主能批准" });

    const req = room.rebuyRequests.find((r) => r.id === requestId);
    if (!req) return ack?.({ ok: false, error: "请求不存在" });
    const target = findPlayerById(room, req.playerId);
    if (!target) return ack?.({ ok: false, error: "玩家不在了" });

    target.stack += req.amount;
    target.totalBuyIn += req.amount;
    room.rebuyRequests = room.rebuyRequests.filter((r) => r.id !== requestId);
    ack?.({ ok: true });
    broadcastRoomState(room);
    emitToPlayer(room, req.playerId, "rebuy:approved", { amount: req.amount });
  });

  socket.on("rebuy:reject", ({ requestId }, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "不在房间里" });
    const me = findPlayerBySocket(room, socket.id);
    if (!me || room.host !== me.id) return ack?.({ ok: false, error: "只有房主能操作" });

    const req = room.rebuyRequests.find((r) => r.id === requestId);
    if (!req) return ack?.({ ok: false, error: "请求不存在" });
    room.rebuyRequests = room.rebuyRequests.filter((r) => r.id !== requestId);
    ack?.({ ok: true });
    broadcastRoomState(room);
    emitToPlayer(room, req.playerId, "rebuy:rejected", {});
  });

  // 表情互动：广播到房间
  socket.on("emoji:send", ({ emoji }, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false });
    const me = findPlayerBySocket(room, socket.id);
    if (!me) return ack?.({ ok: false });
    emoji = String(emoji || "").slice(0, 4);
    if (!emoji) return ack?.({ ok: false });
    io.to(room.code).emit("emoji:from", {
      playerId: me.id,
      name: me.name,
      emoji,
      ts: Date.now(),
    });
    ack?.({ ok: true });
  });

  socket.on("chat:send", ({ text }, ack) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false });
    const me = findPlayerBySocket(room, socket.id);
    if (!me) return ack?.({ ok: false });
    text = String(text || "").trim().slice(0, 200);
    if (!text) return ack?.({ ok: false });

    const msg = { id: Date.now() + Math.random(), name: me.name, text, ts: Date.now() };
    room.chatLog.push(msg);
    if (room.chatLog.length > CHAT_HISTORY_LIMIT) room.chatLog = room.chatLog.slice(-CHAT_HISTORY_LIMIT);
    io.to(room.code).emit("chat:message", msg);
    ack?.({ ok: true });
  });

  socket.on("disconnect", () => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;
    const p = findPlayerBySocket(room, socket.id);
    if (!p) return;

    p.online = false;
    p.disconnectedAt = Date.now();
    p.socketId = null;

    // 牌局中断线处理（仅德州；炸金花玩家断线先不自动操作，靠超时/重连）
    if (room.phase === "playing" && room.game && room.config.gameType !== "zhajinhua") {
      const gp = room.game.players.find((g) => g.id === p.id);
      if (gp && !gp.folded) {
        if (room.game.currentPlayerIdx >= 0 && room.game.players[room.game.currentPlayerIdx].id === p.id) {
          try { game.applyAction(room.game, p.id, "fold"); syncStacksFromGame(room); } catch {}
        } else {
          gp.folded = true;
          gp.acted = true;
        }
      }
    }

    // 房主下线不立即转移，给他重连机会（清理任务超时才转）

    broadcastRoomState(room);
    console.log(`[disconnect] ${p.name} 离线 (still in ${room.code})`);
  });
});

const PORT = process.env.PORT || 3456;
server.listen(PORT, () => {
  console.log(`\n♠♥♣♦  整点服务器已启动`);
  console.log(`   浏览器打开: http://localhost:${PORT}`);
  console.log(`   按 Ctrl+C 停止\n`);
});
