const CACHE="lernzettel-v2";
self.addEventListener("install",function(){self.skipWaiting();});
self.addEventListener("activate",function(e){e.waitUntil(self.clients.claim());});
self.addEventListener("fetch",function(e){
if(e.request.method!=="GET")return;
if(new URL(e.request.url).origin!==self.location.origin)return;
e.respondWith(fetch(e.request,{cache:"no-cache"}).then(function(r){
if(r.ok){const c=r.clone();caches.open(CACHE).then(function(x){x.put(e.request,c);});}
return r;
}).catch(function(){return caches.match(e.request,{ignoreSearch:true});}));
});
