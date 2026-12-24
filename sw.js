// ختمة: عامل الخدمة (فتح سريع + العمل بدون إنترنت + الإشعارات)
const CACHE = 'khatma-v25';
// ملفات ثابتة: اسمها فيه رقم إصدارها، فلا تتغير أبداً. تُحفظ في مخزن دائم لا يُمسح مع كل تحديث
const STATIC = 'khatma-static-v1';
const SB_LIB = '/supabase-2.117.3.js';
const TEXT = '/quran-text-v2.js';
const FIXED = [SB_LIB, TEXT, '/kfgqpc-hafs-v22.ttf', '/honorifics.woff2'];
const QCF_CACHE = 'khatma-qcf-v1'; // صفحات وخطوط مصحف المدينة (تُحفظ عشان تفتح بدون إنترنت)
const KEEP = [CACHE, STATIC, QCF_CACHE];
const isQcf = (u) => u.host === 'cdn.jsdelivr.net' && u.pathname.startsWith('/npm/quran-qcf4@');
const isStatic = (u) => (u.origin === location.origin && FIXED.includes(u.pathname)) || u.host === 'fonts.googleapis.com' || u.host === 'fonts.gstatic.com';

// طلب من الشبكة بمهلة: لو الشبكة علّقت (نت ضعيف، أو متصفح يمنع الطلب) لا ينتظر التطبيق للأبد
const timed = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then((x) => { clearTimeout(t); res(x); }, (e) => { clearTimeout(t); rej(e); }); });

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    // كل ملف لوحده: فشل ملف واحد لا يُضيّع حفظ الباقي
    const c = await caches.open(CACHE);
    await Promise.allSettled(['/', '/manifest.json', '/icon-192.png', '/badge-96.png'].map((f) => c.add(f)));
    const s = await caches.open(STATIC);
    await Promise.allSettled(FIXED.filter((f) => f !== TEXT).map(async (f) => { if (!(await s.match(f))) await s.add(f); }));
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const s = await caches.open(STATIC), c = await caches.open(CACHE);
    for (const k of await caches.keys()) {
      if (KEEP.includes(k)) continue;
      // قبل مسح مخزن قديم: انقل منه ما لم يُحفظ في المخزن الجديد (الملفات الثابتة والصفحة)
      try {
        const old = await caches.open(k);
        for (const req of await old.keys()) {
          const u = new URL(req.url);
          const dst = isStatic(u) ? s : (u.origin === location.origin && u.pathname === '/') ? c : null;
          if (dst && !(await dst.match(req))) { const r = await old.match(req); if (r) await dst.put(req, r); }
        }
      } catch (_) {}
      await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);

  if (isQcf(u)) {
    e.respondWith(caches.open(QCF_CACHE).then(async (c) => {
      const hit = await c.match(r.url);
      if (hit) return hit;
      const res = await fetch(r);
      if (res.ok) c.put(r.url, res.clone());
      return res;
    }));
    return;
  }

  if (isStatic(u)) {
    e.respondWith(caches.open(STATIC).then(async (s) => {
      const hit = (await s.match(r)) || (await caches.match(r));
      if (hit) return hit;
      const res = await timed(fetch(r), 15000);
      if (res.ok || res.type === 'opaque') s.put(r, res.clone());
      return res;
    }));
    return;
  }

  // الصفحة: تفتح فوراً من النسخة المحفوظة، وتتحدث في الخلفية للمرة القادمة
  // الواجهة التجريبية (/next/) لحسابات محددة: من الشبكة أولاً، وتُحفظ منفصلة عن الصفحة الرئيسية
  if (r.mode === 'navigate' && u.origin === location.origin && u.pathname.startsWith('/next')) {
    e.respondWith(caches.open(CACHE).then((c) => timed(fetch(r), 15000).then((res) => { if (res.ok) c.put('/next/', res.clone()); return res; })
      .catch(() => c.match('/next/').then((h) => h || caches.match('/')))));
    return;
  }
  if (r.mode === 'navigate' && u.origin === location.origin && u.pathname !== '/privacy.html' && u.pathname !== '/delete-account.html' && u.pathname !== '/huda.html') {
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = (await c.match('/')) || (await caches.match('/'));
      const net = fetch(r).then((res) => { if (res.ok) c.put('/', res.clone()); return res; });
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
      return net.catch(() => caches.match('/'));
    }));
  }
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'ختمة', {
    body: d.body || '',
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    dir: 'rtl',
    lang: 'ar',
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if ('focus' in c) { await c.focus(); c.postMessage('push'); return; }
    }
    // ?push=1: التطبيق يفتح مجموعة أحدث تنبيه (تلاوة أو تدبر)
    await self.clients.openWindow((e.notification.data && e.notification.data.url || '/') + '?push=1');
  })());
});
