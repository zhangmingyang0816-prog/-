// 整点 PWA Service Worker —— 仅为"可安装 + 壳加速"，联机数据永远走网络
// 策略：network-first（在线总是拿最新代码，离线/弱网才回退缓存）
const CACHE = "zhengdian-shell-v1";
const SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon-180.png",
  "./favicon-32.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;                         // 只处理 GET
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // 跨域(如 CDN)不碰
  if (url.pathname.startsWith("/socket.io")) return;        // 实时连接绝不拦截

  // network-first：优先网络并顺手更新缓存，断网时回退缓存
  e.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
  );
});
