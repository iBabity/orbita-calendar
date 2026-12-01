// Private events and API responses are never cached on the device.
const page=(title,heading,text)=>new Response('<html lang="pt-BR"><meta name="viewport" content="width=device-width"><title>Órbita • '+title+'</title><body style="font:18px system-ui;padding:48px;background:#faf9f6"><h1>'+heading+'</h1><p>'+text+'</p><button onclick="location.reload()">Tentar novamente</button></body></html>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{if(e.request.mode==='navigate')e.respondWith(fetch(e.request).catch(()=>navigator.onLine===false?page('Sem conexão','Você está sem conexão','Conecte-se à internet para acessar sua agenda sincronizada.'):page('Indisponível','Não foi possível abrir o Órbita','O servidor não respondeu. Verifique se ele está em execução e tente novamente.')))});
