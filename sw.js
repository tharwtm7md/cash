const CACHE='signals-v1';
const SHELL=['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png','apple-touch-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  // أي حاجة برا الموقع (بايننس، الخطوط) تعدي من غير كاش، عشان الأسعار تفضل حية
  if(r.method!=='GET'||u.origin!==location.origin)return;
  // الشبكة الأول عشان التحديثات توصل، والكاش لو مفيش نت
  e.respondWith(fetch(r).then(res=>{const c=res.clone();caches.open(CACHE).then(x=>x.put(r,c));return res})
    .catch(()=>caches.match(r).then(m=>m||caches.match('index.html'))));
});
