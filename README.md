# 🍻 整点 · 朋友局 ♠♥♣♦

仅用于朋友间网页版测试。纯虚拟筹码，无买卖、无充值、无上架。

## 启动方式

### 第一次：装依赖

```
cd C:\Users\a\Desktop\dice-game
npm install
```

### 每次启动

```
npm start
```

浏览器打开：**http://localhost:3456**

### 怎么停

回到运行的终端按 **Ctrl + C**。

## 规则

- 2-12 人 / 桌
- 每人起始 1000 筹码
- 小盲 10 / 大盲 20，固定不增长
- 庄家位每手轮换
- 标准 No-Limit Hold'em
- All-in 自动 side pot
- 弃牌剩 1 人 → 直接拿下底池
- 谁先输光筹码 → 出局
- 最后一人拿走全部 → 这局结束

## 项目结构

```
dice-game/
├── server.js      # Express + Socket.IO 后端
├── game.js        # 扑克核心逻辑（牌型判定 / 状态机 / 下注 / 摊牌）
├── package.json
├── public/
│   ├── index.html
│   ├── style.css
│   └── app.js
└── README.md
```

## 注意事项

⚠️ **只在朋友间私密玩**。不要：
- 公开发布到外人能用的网址
- 加入"充值买筹码"功能
- 上架任何 App 商店
- 让筹码出现任何买卖、抵押、兑换的可能

一旦超出上面任一项，就触及国内对线上德州扑克的法律红线。
