/**
 * 梦幻炸金花 · 核心游戏逻辑
 *
 * 规则速查：
 *  - 9 人桌，一副 54 张含大小王
 *  - 每人 2 张实牌 + 自动幻想 1 张组成 3 张牌型
 *  - 大小王是癞子（充任何牌）
 *  - 牌型从高到低：
 *      二五特殊（2 张实牌为 2 和 5、不同花色，且都不是癞子）→ 压一切
 *      纯豹子（2 张实牌 rank 相同 + 幻想第 3 张）
 *      癞子豹子（含癞子凑成的豹子）
 *      同花顺 / 同花 / 顺子 / 对子
 *  - 一轮：发牌 → 闲家全部下注 1-4 → 庄家看牌 → 庄家最多留 3 家不开（按人数 3/6/9/12 递增）→ 其余闲家选服/不服 → 结算
 *  - 服=赔 1 倍下注；不服开牌=输赢 2 倍下注；平局=钱不动、牌保留
 *  - 庄家任期内一直发牌、直到牌不够 → 换下家坐庄
 *  - 所有人当过庄 → 游戏结束
 */

// ============================================================
// 牌型等级（数值越大越大）
// ============================================================
const HAND = {
  PAIR:           2,
  STRAIGHT:       3,
  FLUSH:          4,
  STRAIGHT_FLUSH: 5,
  WILD_TRIPS:     6,    // 癞子豹子
  PURE_TRIPS:     7,    // 纯豹子
  SPECIAL_25:     8,    // 二五特殊
};
const HAND_NAMES = {
  2: "对子", 3: "顺子", 4: "同花", 5: "同花顺",
  6: "癞子豹子", 7: "纯豹子", 8: "二五特殊",
};

// ============================================================
// 喝酒令（酒局玩法 · 够狠基调，单位：口）
// ============================================================
// 喝酒计分 = 押注口数 × 倍数（押注 1-4 口，4 口 = 1 杯）
const FOLD_MULT = 1;       // 服：喝押注口数（赔 1 倍）
const SHOWDOWN_MULT = 2;   // 不服开牌 / 平局庄家赢：喝 2 倍

// 庄家可留几家不开 = f(本局人数)：3人全开、4-6留1、7-9留2、10-12留3
function maxKeep(n) { return Math.max(0, Math.min(3, Math.floor((n - 1) / 3))); }

// ============================================================
// 随机事件卡（酒局助兴 · 仅在有人连输 3 次后触发，由 server 在下一手开局调用）
// ============================================================
const ZJH_EVENTS = ["cheers", "chosen", "truth", "double"];
function forceRollEvent(state) {
  const type = ZJH_EVENTS[Math.floor(Math.random() * ZJH_EVENTS.length)];
  const payload = { type, seq: `${Date.now()}_${Math.random().toString(36).slice(2)}` };
  // 天选之子 / 真心话需要随机点一个有牌的闲家
  if (type === "chosen" || type === "truth") {
    const cands = state.players.filter((p, i) => i !== state.dealerIdx && p.hasCards);
    if (cands.length === 0) { state.event = null; return; }
    const pick = cands[Math.floor(Math.random() * cands.length)];
    payload.targetId = pick.id;
    payload.targetName = pick.name;
  }
  if (type === "double") state.doubleDrinks = true;   // 在手首调用，本手翻倍
  state.event = payload;
}

// ============================================================
// 牌组
// ============================================================
function makeDeck() {
  const suits = ["h", "d", "c", "s"];
  const deck = [];
  for (let r = 2; r <= 14; r++) {
    for (const s of suits) deck.push({ r, s });
  }
  // 小王、大王
  deck.push({ r: 15, s: "?", joker: "small" });
  deck.push({ r: 16, s: "?", joker: "big" });
  return deck;
}
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const isJoker = (c) => !!(c && c.joker);

// ============================================================
// 牌型评估（输入：2 张实牌；含自动 1 张幻想）
// ============================================================
function evaluateHand(realCards) {
  if (!realCards || realCards.length !== 2) return { rank: 0, name: "?", score: [0] };
  const [a, b] = realCards;

  // 二五特殊：2 张实牌都是非癞子，分别是 2 和 5，且不同花色
  if (!isJoker(a) && !isJoker(b)) {
    const ranks = [a.r, b.r].sort((x, y) => x - y);
    if (ranks[0] === 2 && ranks[1] === 5 && a.s !== b.s) {
      return { rank: HAND.SPECIAL_25, name: HAND_NAMES[HAND.SPECIAL_25], score: [HAND.SPECIAL_25] };
    }
  }

  const jokerCount = (isJoker(a) ? 1 : 0) + (isJoker(b) ? 1 : 0);

  // 纯豹子：2 张实牌都不是癞子且 rank 相同
  if (!isJoker(a) && !isJoker(b) && a.r === b.r) {
    return { rank: HAND.PURE_TRIPS, name: HAND_NAMES[HAND.PURE_TRIPS], score: [HAND.PURE_TRIPS, a.r] };
  }

  // 癞子豹子：至少有 1 张癞子
  if (jokerCount >= 1) {
    let mainRank;
    if (jokerCount === 2) {
      // 2 张都是癞子 + 1 张幻想 → 全自由，凑最大豹子 = A
      mainRank = 14;
    } else {
      mainRank = isJoker(a) ? b.r : a.r;
    }
    return { rank: HAND.WILD_TRIPS, name: HAND_NAMES[HAND.WILD_TRIPS], score: [HAND.WILD_TRIPS, mainRank] };
  }

  // 到这里：2 张实牌都是非癞子，且 rank 不同
  const sameSuit = a.s === b.s;
  const sortedRanks = [a.r, b.r].sort((x, y) => x - y);
  const [lo, hi] = sortedRanks;
  const diff = hi - lo;

  // 顺子可行性：差距 ≤ 2，幻想 1 张能填中或扩展
  // diff = 1 → 幻想 hi+1 或 lo-1 凑顺子，最高 = min(14, hi+1)
  // diff = 2 → 幻想 lo+1 凑顺子，最高 = hi
  const canMakeStraight = diff >= 1 && diff <= 2;
  const straightHigh = diff === 1 ? Math.min(14, hi + 1) : hi;

  // 同花顺
  if (sameSuit && canMakeStraight) {
    return { rank: HAND.STRAIGHT_FLUSH, name: HAND_NAMES[HAND.STRAIGHT_FLUSH], score: [HAND.STRAIGHT_FLUSH, straightHigh] };
  }
  // 同花（幻想任意，三张同花色，取最高两张比）
  if (sameSuit) {
    return { rank: HAND.FLUSH, name: HAND_NAMES[HAND.FLUSH], score: [HAND.FLUSH, hi, lo] };
  }
  // 顺子（非同花）
  if (canMakeStraight) {
    return { rank: HAND.STRAIGHT, name: HAND_NAMES[HAND.STRAIGHT], score: [HAND.STRAIGHT, straightHigh] };
  }
  // 对子：幻想等于其中一张 → 一对（值取较大那张）
  return { rank: HAND.PAIR, name: HAND_NAMES[HAND.PAIR], score: [HAND.PAIR, hi, lo] };
}

function compareScore(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const av = a[i] || 0, bv = b[i] || 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

// ============================================================
// 游戏状态创建
// ============================================================
function createGame(seatedPlayers, dealerIdx) {
  const deck = shuffle(makeDeck());
  return {
    phase: "dealing",   // dealing | betting | decision | challenge | showdown | round-end | dealer-done
    dealerIdx,
    deck,
    discard: [],
    bettingRound: 0,
    bettingTurn: -1,
    keptIds: [],        // 庄家本轮选择留不开的玩家
    players: seatedPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      stack: p.stack,
      cards: [],
      hasCards: false,
      currentBet: 0,
      decision: null,       // null | "服" | "不服" | "kept"
    })),
    lastResults: null,      // 上一手结算结果（用于前端展示）
    event: null,            // 本手随机事件卡
    doubleDrinks: false,    // 本手喝酒翻倍
    respondTurn: -1,        // 当前轮到响应（服/不服）的闲家 idx
    opened: [],             // 已不服开牌的家（牌对所有人亮；庄家牌不在内，保密到结算）
    results: [],            // 本手开牌中间结果
    titles: [],             // 本手称号（偷鸡大王 / 抓鸡哥）
    redrawCount: 0,         // 本手庄家连续换牌次数
  };
}

// 偷鸡判定：押得大（≥3）但牌很小（≤对子）
function isStealHand(p) {
  if (!p.cards || p.currentBet < 3) return false;
  return evaluateHand(p.cards).rank <= HAND.PAIR;
}

// ============================================================
// 发牌阶段
// ============================================================
function dealRound(state) {
  // 给所有没保留牌的玩家发 2 张
  // 庄家也每轮发新牌
  // 检查牌够不够
  const needCards = state.players.filter((p) => !p.hasCards).length * 2;
  if (state.deck.length < needCards) {
    state.phase = "dealer-done";
    return false;
  }

  for (const p of state.players) {
    if (!p.hasCards) {
      // 上一轮留在 cards 里仅用于展示的旧牌，这时丢进弃牌堆
      if (p.cards && p.cards.length) state.discard.push(...p.cards);
      p.cards = [state.deck.pop(), state.deck.pop()];
      p.hasCards = true;
    }
    p.currentBet = 0;
    p.decision = null;
  }
  state.keptIds = [];
  state.bettingRound++;
  state.phase = "betting";
  state.event = null;          // 事件改由连输 3 次触发（server 在发牌后调 forceRollEvent）
  state.doubleDrinks = false;
  state.respondTurn = -1;      // 新一手重置响应指针
  state.opened = [];
  state.results = [];
  state.titles = [];
  state.redrawCount = 0;

  // 第一个下注者 = 庄家左手（顺时针下一个），不能是庄家本人
  state.bettingTurn = nextBettorIdx(state, state.dealerIdx);
  return true;
}

function nextBettorIdx(state, fromIdx) {
  for (let i = 1; i <= state.players.length; i++) {
    const idx = (fromIdx + i) % state.players.length;
    if (idx === state.dealerIdx) continue;
    const p = state.players[idx];
    if (p.hasCards && p.currentBet === 0) return idx;
  }
  return -1;
}

// ============================================================
// 闲家下注
// ============================================================
function applyBet(state, playerId, amount) {
  if (state.phase !== "betting") return { ok: false, error: "不在下注阶段" };
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx < 0) return { ok: false, error: "玩家不存在" };
  if (idx === state.dealerIdx) return { ok: false, error: "庄家不下注" };
  if (state.bettingTurn !== idx) return { ok: false, error: "不是你的回合" };
  const p = state.players[idx];
  amount = Math.floor(Number(amount));
  if (!(amount >= 1 && amount <= 4)) return { ok: false, error: "押注 1-4 口" };

  p.currentBet = amount;
  state.bettingTurn = nextBettorIdx(state, idx);
  if (state.bettingTurn === -1) {
    state.phase = "decision";
  }
  return { ok: true };
}

// ============================================================
// 庄家选择留几家不开（最多 2 家）
// ============================================================
function applyDealerKeep(state, dealerId, keepIds) {
  if (state.phase !== "decision") return { ok: false, error: "不在庄家决定阶段" };
  if (state.players[state.dealerIdx].id !== dealerId) return { ok: false, error: "你不是庄家" };
  if (!Array.isArray(keepIds)) keepIds = [];
  const limit = maxKeep(state.players.length);
  if (keepIds.length > limit) return { ok: false, error: limit === 0 ? "本局人数少，必须全开" : `最多留 ${limit} 家` };

  // 校验：每个 id 必须是有效闲家
  for (const id of keepIds) {
    const p = state.players.find((x) => x.id === id);
    if (!p || state.players.indexOf(p) === state.dealerIdx) {
      return { ok: false, error: "无效的留家" };
    }
    if (!p.hasCards || p.currentBet === 0) {
      return { ok: false, error: "该家不能留（没下注）" };
    }
  }

  // 标记留家 + 初始化开牌状态
  state.keptIds = keepIds;
  state.results = [];
  state.opened = [];
  for (const id of keepIds) {
    const p = state.players.find((x) => x.id === id);
    p.decision = "kept";
    state.results.push({ playerId: p.id, playerName: p.name, type: "kept", amount: 0, playerHand: null });
  }
  state.phase = "challenge";

  // 按座位顺序，从庄家下一个开始，找第一个需要表态的闲家
  state.respondTurn = nextResponder(state, state.dealerIdx);
  if (state.respondTurn < 0) {
    finalizeShowdown(state);   // 没人需要表态（全被留了）→ 直接结算
  }
  return { ok: true };
}

// ============================================================
// 庄家投降：看牌后认怂，赔各家 1 倍，不开牌
// ============================================================
function applyDealerSurrender(state, dealerId) {
  if (state.phase !== "decision") return { ok: false, error: "只能在决定阶段投降" };
  if (state.players[state.dealerIdx].id !== dealerId) return { ok: false, error: "你不是庄家" };

  const dealer = state.players[state.dealerIdx];
  const dealerHand = evaluateHand(dealer.cards);
  const results = [];

  const titles = [];
  let dealerOwes = 0;   // 庄家投降，赔各家 1 倍 → 喝各家押注之和（不对冲）
  for (let i = 0; i < state.players.length; i++) {
    if (i === state.dealerIdx) continue;
    const p = state.players[i];
    if (!p.hasCards || p.currentBet === 0) continue;

    dealerOwes += p.currentBet * FOLD_MULT;
    const playerHand = evaluateHand(p.cards);
    // 庄家投降放过了你，而你押得大牌却很小 → 偷鸡大王
    if (isStealHand(p)) titles.push({ playerId: p.id, playerName: p.name, title: "偷鸡大王" });
    results.push({
      playerId: p.id, playerName: p.name,
      type: "player-win", amount: p.currentBet,
      playerHand: playerHand.name, dealerHand: dealerHand.name,
      drinks: 0, drinker: null,   // 闲家赢不喝，庄家自罚见 dealerSelfDrinks
    });
    p.hasCards = false;  // 下一轮重发
  }

  dealer.hasCards = false;
  state.lastResults = {
    dealerName: dealer.name,
    dealerHand: dealerHand.name,
    dealerSurrendered: true,
    dealerSelfDrinks: dealerOwes * (state.doubleDrinks ? 2 : 1),
    doubleDrinks: state.doubleDrinks,
    results,
    titles,
  };
  state.phase = "round-end";
  return { ok: true };
}

// ============================================================
// 庄家嫌自己牌小，提前换牌（罚自己 1 杯，只换庄家牌，闲家牌/下注不动）
// ============================================================
function applyDealerRedraw(state, dealerId) {
  if (state.phase !== "decision") return { ok: false, error: "只能在决定阶段换牌" };
  if (state.players[state.dealerIdx].id !== dealerId) return { ok: false, error: "你不是庄家" };
  if (state.deck.length < 2) return { ok: false, error: "牌不够了，没法换，只能看牌决定" };
  const dealer = state.players[state.dealerIdx];
  if (dealer.cards?.length) state.discard.push(...dealer.cards);
  dealer.cards = [state.deck.pop(), state.deck.pop()];
  state.redrawCount = (state.redrawCount || 0) + 1;   // 本手连续换牌次数
  return { ok: true, count: state.redrawCount };
}

// ============================================================
// 闲家响应庄家挑战：服 / 不服
// ============================================================
function applyResponse(state, playerId, response) {
  if (state.phase !== "challenge") return { ok: false, error: "不在挑战阶段" };
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx < 0) return { ok: false, error: "玩家不存在" };
  if (idx !== state.respondTurn) return { ok: false, error: "还没轮到你" };   // 按顺序，一家一家来
  const p = state.players[idx];
  if (response !== "服" && response !== "不服") return { ok: false, error: "无效响应" };

  p.decision = response;
  if (response === "服") {
    state.results.push({ playerId: p.id, playerName: p.name, type: "fold", amount: p.currentBet, playerHand: null, drinks: p.currentBet * FOLD_MULT, drinker: "player" });
    p.hasCards = false;
  } else {
    // 不服 → 庄家亮牌跟这家开比（只出输赢，庄家具体牌保密到结算）
    const dealer = state.players[state.dealerIdx];
    const dealerHand = evaluateHand(dealer.cards);
    const playerHand = evaluateHand(p.cards);
    const cmp = compareScore(playerHand.score, dealerHand.score);
    const owe = p.currentBet * SHOWDOWN_MULT;   // 开牌 = 2 倍
    if (cmp > 0) {
      state.results.push({ playerId: p.id, playerName: p.name, type: "player-win", amount: p.currentBet, playerHand: playerHand.name, dealerHand: dealerHand.name, drinks: owe, drinker: "dealer" });
      // 不服开牌、还赢了庄家 → 抓鸡哥（抓住庄家的弱牌）
      state.titles.push({ playerId: p.id, playerName: p.name, title: "抓鸡哥" });
    } else if (cmp < 0) {
      state.results.push({ playerId: p.id, playerName: p.name, type: "dealer-win", amount: p.currentBet, playerHand: playerHand.name, dealerHand: dealerHand.name, drinks: owe, drinker: "player" });
    } else {
      state.results.push({ playerId: p.id, playerName: p.name, type: "tie", amount: p.currentBet, playerHand: playerHand.name, dealerHand: dealerHand.name, drinks: owe, drinker: "player" });
    }
    state.opened.push(p.id);   // 这家牌亮（庄家牌仍盖）
    p.hasCards = false;
  }

  // 轮到下一家
  state.respondTurn = nextResponder(state, idx);
  if (state.respondTurn < 0) finalizeShowdown(state);
  return { ok: true };
}

// ============================================================
// 按座位顺序找下一个需要表态（服/不服）的闲家
// ============================================================
function nextResponder(state, fromIdx) {
  for (let i = 1; i <= state.players.length; i++) {
    const idx = (fromIdx + i) % state.players.length;
    if (idx === state.dealerIdx) continue;
    const p = state.players[idx];
    if (p.hasCards && p.currentBet > 0 && p.decision === null) return idx;
  }
  return -1;
}

// 全部表态完 → 汇总结算（这时才亮庄家牌）
function finalizeShowdown(state) {
  const dealer = state.players[state.dealerIdx];
  const dealerHand = evaluateHand(dealer.cards);
  dealer.hasCards = false;
  const results = state.results || [];
  if (state.doubleDrinks) {
    for (const r of results) if (r.drinks) r.drinks *= 2;
  }
  // 偷鸡大王：被庄家「留」下没开（庄家不敢开）、押得大却牌很小
  for (const r of results) {
    if (r.type !== "kept") continue;
    const p = state.players.find((x) => x.id === r.playerId);
    if (p && isStealHand(p)) state.titles.push({ playerId: p.id, playerName: p.name, title: "偷鸡大王" });
  }
  state.lastResults = {
    dealerName: dealer.name,
    dealerHand: dealerHand.name,
    doubleDrinks: state.doubleDrinks,
    results,
    titles: state.titles || [],
  };
  state.phase = "round-end";
}

// ============================================================
// 进入下一轮（同一庄家任期内）或结束庄家任期
// ============================================================
function startNextRound(state) {
  if (state.phase !== "round-end") return { ok: false, error: "不在轮结束阶段" };
  // 重置 currentBet / decision
  for (const p of state.players) {
    p.currentBet = 0;
    p.decision = null;
  }
  state.keptIds = [];
  // 尝试发新牌
  const dealt = dealRound(state);
  if (!dealt) {
    // 牌不够 → 庄家任期结束
    return { ok: true, dealerDone: true };
  }
  return { ok: true };
}

// ============================================================
// 序列化（公共状态：不含别人的牌）
// ============================================================
function getPublicState(state, viewerId) {
  const viewerIdx = state.players.findIndex((p) => p.id === viewerId);
  const isDealer = viewerIdx === state.dealerIdx;
  const fullReveal = state.phase === "round-end";
  const opened = state.opened || [];
  // 庄家在 decision/challenge 一直能看所有牌（他已审过）
  const dealerSeesAll = isDealer && (state.phase === "decision" || state.phase === "challenge" || fullReveal);

  return {
    phase: state.phase,
    dealerIdx: state.dealerIdx,
    bettingRound: state.bettingRound,
    bettingTurn: state.bettingTurn,
    keptIds: state.keptIds,
    maxKeep: maxKeep(state.players.length),
    deckRemaining: state.deck.length,
    respondTurn: state.respondTurn,
    opened: opened,
    players: state.players.map((p, idx) => ({
      id: p.id,
      name: p.name,
      stack: p.stack,
      hasCards: p.hasCards,
      currentBet: p.currentBet,
      decision: p.decision,
      // 牌可见性：自己 / 庄家(审过) / 结算才全亮。
      // 挑战阶段所有人的牌都盖着（不服也只出输赢、不亮牌），整轮结束统一开牌
      cards: (
        idx === viewerIdx
        || dealerSeesAll
        || fullReveal
      ) ? p.cards : null,
    })),
    lastResults: state.lastResults,
    showdownResults: state.phase === "challenge" ? (state.results || []) : null,
    event: state.event,
  };
}

function getPrivateCards(state, playerId) {
  const p = state.players.find((x) => x.id === playerId);
  return p ? p.cards : [];
}

module.exports = {
  HAND, HAND_NAMES,
  makeDeck, shuffle, evaluateHand, compareScore,
  createGame, dealRound, applyBet, applyDealerKeep, applyDealerSurrender, applyDealerRedraw, applyResponse,
  startNextRound, getPublicState, getPrivateCards, forceRollEvent,
};
