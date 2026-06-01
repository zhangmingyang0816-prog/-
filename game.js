/**
 * 德州扑克 · 核心游戏逻辑
 *
 * 暴露：
 *   createHand(players)       - 开一手新牌
 *   playerAction(state, ...)  - 玩家动作（弃牌/看牌/跟注/加注/全下）
 *   evaluateHand(cards)       - 7 张牌中挑最佳 5 张并评分
 *   compareScore(a, b)        - 比分
 *   getPublicState(state)     - 序列化对外的公共状态（不含别人手牌）
 *   getPrivateCards(state, playerId) - 玩家自己的手牌
 *
 * 牌的表示：{ r: 2-14, s: 'h'|'d'|'c'|'s' }  (11=J, 12=Q, 13=K, 14=A)
 */

const HAND_RANKS = {
  HIGH_CARD: 1,
  PAIR: 2,
  TWO_PAIR: 3,
  THREE_OF_KIND: 4,
  STRAIGHT: 5,
  FLUSH: 6,
  FULL_HOUSE: 7,
  FOUR_OF_KIND: 8,
  STRAIGHT_FLUSH: 9,
  ROYAL_FLUSH: 10,
};

const HAND_NAMES_CN = {
  1: "高牌", 2: "一对", 3: "两对", 4: "三条", 5: "顺子",
  6: "同花", 7: "葫芦", 8: "四条", 9: "同花顺", 10: "皇家同花顺",
};

// ============================================================
// 牌组
// ============================================================
function makeDeck() {
  const suits = ["h", "d", "c", "s"];
  const deck = [];
  for (let r = 2; r <= 14; r++) {
    for (const s of suits) deck.push({ r, s });
  }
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

// ============================================================
// 牌型判定
// ============================================================
function evaluateFive(cards) {
  const sorted = [...cards].sort((a, b) => b.r - a.r);
  const ranks = sorted.map((c) => c.r);
  const suits = sorted.map((c) => c.s);

  const isFlush = suits.every((s) => s === suits[0]);

  // 顺子（含 A-2-3-4-5 的轮子）
  let isStraight = false;
  let straightHigh = 0;
  if (new Set(ranks).size === 5 && ranks[0] - ranks[4] === 4) {
    isStraight = true;
    straightHigh = ranks[0];
  } else if (
    ranks[0] === 14 && ranks[1] === 5 && ranks[2] === 4 &&
    ranks[3] === 3 && ranks[4] === 2
  ) {
    isStraight = true;
    straightHigh = 5;
  }

  // 同花顺 / 皇家同花顺
  if (isFlush && isStraight) {
    if (straightHigh === 14) {
      return { rank: HAND_RANKS.ROYAL_FLUSH, score: [10, 14] };
    }
    return { rank: HAND_RANKS.STRAIGHT_FLUSH, score: [9, straightHigh] };
  }

  // 计数
  const counts = {};
  for (const r of ranks) counts[r] = (counts[r] || 0) + 1;
  const grouped = Object.entries(counts)
    .map(([r, n]) => [Number(r), n])
    .sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));
  const countVals = grouped.map((g) => g[1]);

  // 四条
  if (countVals[0] === 4) {
    return { rank: HAND_RANKS.FOUR_OF_KIND, score: [8, grouped[0][0], grouped[1][0]] };
  }
  // 葫芦
  if (countVals[0] === 3 && countVals[1] === 2) {
    return { rank: HAND_RANKS.FULL_HOUSE, score: [7, grouped[0][0], grouped[1][0]] };
  }
  // 同花
  if (isFlush) {
    return { rank: HAND_RANKS.FLUSH, score: [6, ...ranks] };
  }
  // 顺子
  if (isStraight) {
    return { rank: HAND_RANKS.STRAIGHT, score: [5, straightHigh] };
  }
  // 三条
  if (countVals[0] === 3) {
    const kickers = grouped.slice(1).map((g) => g[0]).slice(0, 2);
    return { rank: HAND_RANKS.THREE_OF_KIND, score: [4, grouped[0][0], ...kickers] };
  }
  // 两对
  if (countVals[0] === 2 && countVals[1] === 2) {
    return { rank: HAND_RANKS.TWO_PAIR, score: [3, grouped[0][0], grouped[1][0], grouped[2][0]] };
  }
  // 一对
  if (countVals[0] === 2) {
    const kickers = grouped.slice(1).map((g) => g[0]).slice(0, 3);
    return { rank: HAND_RANKS.PAIR, score: [2, grouped[0][0], ...kickers] };
  }
  // 高牌
  return { rank: HAND_RANKS.HIGH_CARD, score: [1, ...ranks] };
}

/** 从 5-7 张牌中挑最佳 5 张并评分 */
function evaluateHand(cards) {
  if (cards.length <= 5) {
    return { ...evaluateFive(cards), best: [...cards] };
  }
  // 5-7 张：枚举所有 5 张组合
  let best = null;
  const n = cards.length;
  for (let mask = 0; mask < (1 << n); mask++) {
    if (popcount(mask) !== 5) continue;
    const five = [];
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) five.push(cards[i]);
    }
    const res = evaluateFive(five);
    if (!best || compareScore(res.score, best.score) > 0) {
      best = { ...res, best: five };
    }
  }
  return best;
}

function popcount(x) {
  let c = 0;
  while (x) { c += x & 1; x >>>= 1; }
  return c;
}

function compareScore(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const av = a[i] || 0;
    const bv = b[i] || 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

// ============================================================
// 游戏状态
// ============================================================

/**
 * 开一手新牌
 * @param {Player[]} seatedPlayers - 入座玩家（已按座位排好序）
 * @param {number} dealerIdx - 庄家在 seatedPlayers 中的位置
 * @param {number} smallBlind
 * @param {number} bigBlind
 * @returns 完整一手牌的状态
 */
function createHand(seatedPlayers, dealerIdx, smallBlind = 10, bigBlind = 20) {
  const deck = shuffle(makeDeck());
  const state = {
    phase: "preflop",  // preflop | flop | turn | river | showdown | hand-end
    deck,
    community: [],
    pot: 0,
    smallBlind,
    bigBlind,
    dealerIdx,
    sbIdx: -1,
    bbIdx: -1,
    currentBet: 0,
    minRaise: bigBlind,
    lastAggressorIdx: -1,  // 上一个加注或开盲的位置
    currentPlayerIdx: -1,
    players: seatedPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      seatIdx: p.seatIdx,
      stack: p.stack,
      hole: [],
      bet: 0,           // 本轮已下
      totalContrib: 0,  // 本手已下（计算 side pot 用）
      folded: false,
      allIn: false,
      acted: false,
    })),
    actionHistory: [],
    winners: null,
    sidePots: null,  // 仅 showdown 时填
  };

  // 发手牌
  for (const p of state.players) {
    if (p.stack > 0) {
      p.hole = [state.deck.pop(), state.deck.pop()];
    } else {
      p.folded = true;
    }
  }

  // 盲注
  const alive = state.players.filter((p) => !p.folded);
  if (alive.length < 2) {
    state.phase = "hand-end";
    return state;
  }

  // 2 人单挑：庄家是小盲
  let sbIdx, bbIdx;
  if (alive.length === 2) {
    sbIdx = dealerIdx;
    bbIdx = nextActiveIdx(state.players, dealerIdx);
  } else {
    sbIdx = nextActiveIdx(state.players, dealerIdx);
    bbIdx = nextActiveIdx(state.players, sbIdx);
  }
  state.sbIdx = sbIdx;
  state.bbIdx = bbIdx;

  // 下盲注
  postBlind(state, sbIdx, smallBlind);
  postBlind(state, bbIdx, bigBlind);
  state.currentBet = bigBlind;
  state.minRaise = bigBlind;
  state.lastAggressorIdx = bbIdx;

  // 第一个行动：大盲下家（2 人单挑时是小盲/庄家）
  state.currentPlayerIdx = nextActiveIdx(state.players, bbIdx);

  return state;
}

function postBlind(state, idx, amount) {
  const p = state.players[idx];
  const put = Math.min(p.stack, amount);
  p.stack -= put;
  p.bet += put;
  p.totalContrib += put;
  state.pot += put;
  if (p.stack === 0) p.allIn = true;
}

function nextActiveIdx(players, fromIdx) {
  const n = players.length;
  for (let i = 1; i <= n; i++) {
    const idx = (fromIdx + i) % n;
    const p = players[idx];
    if (!p.folded && !p.allIn) return idx;
  }
  // 全部 all-in 或弃牌
  for (let i = 1; i <= n; i++) {
    const idx = (fromIdx + i) % n;
    const p = players[idx];
    if (!p.folded) return idx;
  }
  return -1;
}

// ============================================================
// 玩家动作
// ============================================================
/**
 * @param {string} action - "fold" | "check" | "call" | "raise" | "allin"
 * @param {number} raiseTo - 加注到这个总额（含本轮已下），仅 raise 时有效
 */
function applyAction(state, playerId, action, raiseTo = 0) {
  if (state.phase === "showdown" || state.phase === "hand-end") {
    return { ok: false, error: "本手已结束" };
  }

  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx < 0) return { ok: false, error: "玩家不在牌局" };
  if (idx !== state.currentPlayerIdx) return { ok: false, error: "不是你的回合" };

  const p = state.players[idx];
  if (p.folded || p.allIn) return { ok: false, error: "你已无法行动" };

  const toCall = state.currentBet - p.bet;

  switch (action) {
    case "fold": {
      p.folded = true;
      p.acted = true;
      state.actionHistory.push({ player: p.name, action: "弃牌" });
      break;
    }
    case "check": {
      if (toCall > 0) return { ok: false, error: "需要跟注或加注" };
      p.acted = true;
      state.actionHistory.push({ player: p.name, action: "看牌" });
      break;
    }
    case "call": {
      if (toCall === 0) return { ok: false, error: "无需跟注，请看牌" };
      const put = Math.min(p.stack, toCall);
      p.stack -= put;
      p.bet += put;
      p.totalContrib += put;
      state.pot += put;
      if (p.stack === 0) p.allIn = true;
      p.acted = true;
      state.actionHistory.push({ player: p.name, action: p.allIn ? "全下跟注" : "跟注" });
      break;
    }
    case "raise": {
      const totalRaise = Math.floor(raiseTo);
      const minRaiseTo = state.currentBet + state.minRaise;
      if (totalRaise < minRaiseTo && p.stack + p.bet > minRaiseTo) {
        return { ok: false, error: `加注至少 ${minRaiseTo}` };
      }
      if (totalRaise > p.stack + p.bet) {
        return { ok: false, error: "筹码不足，请选全下" };
      }
      const put = totalRaise - p.bet;
      const raiseAmount = totalRaise - state.currentBet;
      p.stack -= put;
      p.bet = totalRaise;
      p.totalContrib += put;
      state.pot += put;
      state.currentBet = totalRaise;
      state.minRaise = Math.max(state.minRaise, raiseAmount);
      state.lastAggressorIdx = idx;
      // 其他人重新需要行动
      for (const other of state.players) {
        if (other !== p && !other.folded && !other.allIn) other.acted = false;
      }
      if (p.stack === 0) p.allIn = true;
      p.acted = true;
      state.actionHistory.push({ player: p.name, action: `加注到 ${totalRaise}` });
      break;
    }
    case "allin": {
      const put = p.stack;
      const newBet = p.bet + put;
      const raiseAmount = newBet - state.currentBet;
      p.stack = 0;
      p.bet = newBet;
      p.totalContrib += put;
      state.pot += put;
      p.allIn = true;
      // 如果 all-in 数额构成有效加注，更新当前下注
      if (newBet > state.currentBet) {
        const fullRaise = raiseAmount >= state.minRaise;
        state.currentBet = newBet;
        if (fullRaise) {
          state.minRaise = raiseAmount;
          state.lastAggressorIdx = idx;
          for (const other of state.players) {
            if (other !== p && !other.folded && !other.allIn) other.acted = false;
          }
        }
      }
      p.acted = true;
      state.actionHistory.push({ player: p.name, action: `全下 ${put}` });
      break;
    }
    default:
      return { ok: false, error: "未知动作" };
  }

  // 推进
  advance(state);
  return { ok: true };
}

function advance(state) {
  // 只剩 1 个未弃牌 → 立即结束
  const inHand = state.players.filter((p) => !p.folded);
  if (inHand.length === 1) {
    state.phase = "hand-end";
    state.winners = [{ player: inHand[0].id, amount: state.pot, reason: "其他人都弃牌" }];
    inHand[0].stack += state.pot;
    return;
  }

  // 本轮下注结束的判定：所有未弃牌玩家要么 all-in，要么已 acted 且 bet === currentBet
  const stillToAct = state.players.filter(
    (p) => !p.folded && !p.allIn && (!p.acted || p.bet !== state.currentBet)
  );

  if (stillToAct.length > 0) {
    // 继续行动：下一个未弃牌、非 all-in 的人
    state.currentPlayerIdx = nextActiveIdx(state.players, state.currentPlayerIdx);
    return;
  }

  // 进入下一阶段
  nextPhase(state);
}

function nextPhase(state) {
  // 收集本轮下注（已经在 pot 里），重置 bet
  for (const p of state.players) {
    p.bet = 0;
    p.acted = false;
  }
  state.currentBet = 0;
  state.minRaise = state.bigBlind;

  if (state.phase === "preflop") {
    // 翻牌
    state.deck.pop(); // burn
    state.community.push(state.deck.pop(), state.deck.pop(), state.deck.pop());
    state.phase = "flop";
  } else if (state.phase === "flop") {
    state.deck.pop();
    state.community.push(state.deck.pop());
    state.phase = "turn";
  } else if (state.phase === "turn") {
    state.deck.pop();
    state.community.push(state.deck.pop());
    state.phase = "river";
  } else if (state.phase === "river") {
    return doShowdown(state);
  }

  // 后续阶段第一个行动：庄家左手第一个未 fold/all-in 的
  // 如果所有人都 all-in，直接发到河牌再 showdown
  const activeForBetting = state.players.filter((p) => !p.folded && !p.allIn);
  if (activeForBetting.length <= 1) {
    // 没人能行动，自动发完所有公共牌
    while (state.community.length < 5) {
      state.deck.pop();
      state.community.push(state.deck.pop());
    }
    doShowdown(state);
    return;
  }

  state.currentPlayerIdx = nextActiveIdx(state.players, state.dealerIdx);
}

// ============================================================
// 摊牌 + 底池分配（含 side pot）
// ============================================================
function doShowdown(state) {
  state.phase = "showdown";

  const inHand = state.players.filter((p) => !p.folded);

  // 每个玩家的最佳 5 张牌
  const handResults = {};
  for (const p of inHand) {
    handResults[p.id] = evaluateHand([...p.hole, ...state.community]);
  }

  // 计算 side pots
  // 1. 收集所有 totalContrib 的不同档次（升序）
  const contribLevels = [...new Set(
    state.players.filter((p) => p.totalContrib > 0).map((p) => p.totalContrib)
  )].sort((a, b) => a - b);

  // 2. 每个档次构成一个 side pot
  const sidePots = [];
  let prev = 0;
  for (const level of contribLevels) {
    const slice = level - prev;
    const contributors = state.players.filter((p) => p.totalContrib >= level);
    const amount = slice * contributors.length;
    const eligible = contributors.filter((p) => !p.folded).map((p) => p.id);
    if (amount > 0 && eligible.length > 0) {
      sidePots.push({ amount, eligible });
    } else if (amount > 0) {
      // 没人有资格，钱给最后还在手里的人（理论上不该发生，但保底）
      sidePots.push({ amount, eligible: inHand.map((p) => p.id) });
    }
    prev = level;
  }

  // 3. 每个 side pot 分给资格内手牌最大的玩家（可能平分）
  const winnerInfos = [];
  for (const pot of sidePots) {
    let bestScore = null;
    let winners = [];
    for (const pid of pot.eligible) {
      const score = handResults[pid].score;
      if (!bestScore || compareScore(score, bestScore) > 0) {
        bestScore = score;
        winners = [pid];
      } else if (compareScore(score, bestScore) === 0) {
        winners.push(pid);
      }
    }
    const share = Math.floor(pot.amount / winners.length);
    const remainder = pot.amount - share * winners.length;
    for (let i = 0; i < winners.length; i++) {
      const pid = winners[i];
      const player = state.players.find((p) => p.id === pid);
      const give = share + (i < remainder ? 1 : 0);
      player.stack += give;
      winnerInfos.push({
        player: pid,
        amount: give,
        handName: HAND_NAMES_CN[handResults[pid].rank],
        rank: handResults[pid].rank,
      });
    }
  }

  state.sidePots = sidePots;
  state.winners = winnerInfos;
  state.handResults = Object.fromEntries(
    inHand.map((p) => [p.id, {
      handName: HAND_NAMES_CN[handResults[p.id].rank],
      rank: handResults[p.id].rank,
      best: handResults[p.id].best,
    }])
  );

  // 切到 hand-end，让前端 5 秒后请求新一手
  state.phase = "hand-end";
}

// ============================================================
// 序列化
// ============================================================
/** 公共状态（不含别人手牌；showdown 后才暴露所有手牌） */
function getPublicState(state) {
  const showHoles = state.phase === "hand-end" && state.handResults;
  return {
    phase: state.phase,
    community: state.community,
    pot: state.pot,
    currentBet: state.currentBet,
    minRaise: state.minRaise,
    currentPlayerIdx: state.currentPlayerIdx,
    dealerIdx: state.dealerIdx,
    sbIdx: state.sbIdx,
    bbIdx: state.bbIdx,
    smallBlind: state.smallBlind,
    bigBlind: state.bigBlind,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      seatIdx: p.seatIdx,
      stack: p.stack,
      bet: p.bet,
      totalContrib: p.totalContrib,
      folded: p.folded,
      allIn: p.allIn,
      acted: p.acted,
      hole: showHoles && !p.folded ? p.hole : null,
    })),
    actionHistory: state.actionHistory.slice(-30),
    winners: state.winners,
    handResults: state.handResults || null,
  };
}

function getPrivateCards(state, playerId) {
  const p = state.players.find((x) => x.id === playerId);
  return p ? p.hole : [];
}

module.exports = {
  HAND_RANKS,
  HAND_NAMES_CN,
  makeDeck,
  shuffle,
  evaluateHand,
  evaluateFive,
  compareScore,
  createHand,
  applyAction,
  getPublicState,
  getPrivateCards,
};
