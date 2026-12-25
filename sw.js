// Keeps Sunfin on the player's device so the site and the game open without internet.
// Each visit looks for new files and saves them, so other changes need nothing here.
// If this file itself changes, change its ?v= in index.html and game.html too.
const root=new URL('./',self.location).href
const game=root+'game.html',next=game+'?next'
const SITE='sunfin-site',GAME='sunfin-game'
const files=/\.(?:css|js|svg|png|ico|webp|jpe?g|woff2?|webmanifest)$/
const whole=html=>/<title>[^<]*Sunfin/.test(html)&&html.trimEnd().endsWith('</html>')
const find=(store,url)=>store.match(url,{ignoreVary:true})

// Save a plain copy. Browsers refuse a saved page that came from a redirect.
function copy(html,from){
 const headers=new Headers(from.headers)
 for(const name of ['content-encoding','content-length','transfer-encoding'])headers.delete(name)
 return new Response(html,{headers})
}
// Compare the game itself. Some hosts add their own changing scripts to a page.
function core(html){
 const a=html.indexOf('<style>'),b=html.indexOf('</script>',html.lastIndexOf('everythingIn()'))
 return a<0||b<a?html:html.slice(a,b)
}

let working=null,checked=0
const checkGame=response=>working??=saveGame(response).finally(()=>working=null)
async function saveGame(response){
 const store=await caches.open(GAME),now=await find(store,game)
 if(now&&!response&&Date.now()-checked<60000)return
 response??=await fetch(game,{cache:now?'no-cache':'default'})
 if(!response.ok)return
 const html=await response.text()
 if(!whole(html))return
 if(!now)await store.put(game,copy(html,response))
 else if(core(html)===core(await now.text()))await store.delete(next)
 else await store.put(next,copy(html,response))
 checked=Date.now()
}
async function openGame(e){
 const store=await caches.open(GAME),newer=await find(store,next)
 if(newer){await store.put(game,newer);await store.delete(next)}
 const saved=await find(store,game)
 if(saved){e.waitUntil(checkGame().catch(()=>{}));return saved}
 const live=await fetch(e.request)
 if(live.ok)e.waitUntil(checkGame(live.clone()).catch(()=>{}))
 return live
}

// Read the page for the files it uses, and save it only once they are all here.
async function saveSite(response){
 const store=await caches.open(SITE)
 response??=await fetch(root,{cache:'no-cache'})
 if(!response.ok)return
 const html=await response.text(),old=await find(store,root)
 if(!whole(html)||old&&await old.text()===html)return
 const keep=new Set([root])
 const use=async(link,base)=>{
  const url=new URL(link,base)
  if(!url.href.startsWith(root)||!files.test(url.pathname)||keep.has(url.href))return
  keep.add(url.href)
  let file=url.searchParams.has('v')&&await find(store,url.href)
  if(!file){
   file=await fetch(url.href)
   if(!file.ok||/text\/html/.test(file.headers.get('content-type')))throw new Error('Missing '+url.pathname)
   await store.put(url.href,file.clone())
  }
  if(url.pathname.endsWith('.css'))
   for(const [,inner] of (await file.text()).matchAll(/url\(\s*["']?([^"')]+)/g))await use(inner,url.href)
 }
 await Promise.all([...html.matchAll(/<(?:link|img|script)\b[^>]*?\s(?:href|src)="([^"]+)"/g)].map(m=>use(m[1],root)))
 await store.put(root,copy(html,response))
 for(const request of await store.keys())if(!keep.has(request.url))await store.delete(request)
}
// The front page is small, so show the live one unless the connection is down or crawling.
async function openSite(e){
 const saved=await find(await caches.open(SITE),root)
 const live=fetch(e.request).then(r=>{
  if(r.status>=500&&saved)throw new Error('Site is down')
  if(r.ok)e.waitUntil(saveSite(r.clone()).catch(()=>{}))
  return r
 })
 if(!saved)return live
 e.waitUntil(live.catch(()=>{}))
 return Promise.race([live.catch(()=>saved),new Promise(done=>setTimeout(done,4000,saved))])
}
async function openFile(e){
 const saved=await find(await caches.open(SITE),e.request.url)
 if(saved&&new URL(e.request.url).searchParams.has('v'))return saved
 return fetch(e.request).catch(error=>{if(saved)return saved;throw error})
}

addEventListener('install',e=>{
 skipWaiting()
 e.waitUntil(saveSite().catch(()=>{}))
})
addEventListener('activate',e=>e.waitUntil(clients.claim()))
addEventListener('fetch',e=>{
 const url=new URL(e.request.url)
 if(e.request.method!=='GET'||!url.href.startsWith(root))return
 const path=url.origin+url.pathname
 if(e.request.mode==='navigate'){
  if(path===game||path===root+'game')e.respondWith(openGame(e))
  else if([root,root+'index.html',root+'index'].includes(path))e.respondWith(openSite(e))
 }else if(files.test(path))e.respondWith(openFile(e))
})
// A page asks whether the game is saved, and whether a newer one is waiting.
addEventListener('message',e=>{
 if(e.data!=='check')return
 e.waitUntil((async()=>{
  const site=saveSite().catch(()=>{})
  await checkGame().catch(()=>{})
  const store=await caches.open(GAME)
  e.source?.postMessage({saved:!!await find(store,game),newer:!!await find(store,next)})
  await site
 })())
})
