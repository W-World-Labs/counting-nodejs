(() => {
 const words = __TRANSLATIONS__
 const menu = document.getElementById('language')
 let lang = navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
 try {
   const saved = localStorage.getItem('counting.language')
   if (['zh-CN','en'].includes(saved)) lang = saved
 } catch {}
 const zh = new Intl.DisplayNames(['zh-CN'],{type:'region'})
 const en = new Intl.DisplayNames(['en'],{type:'region'})
 for (const el of document.querySelectorAll('[data-cc]')) {
   const cc = el.dataset.cc
   if (/^[A-Z]{2}$/.test(cc)) words[zh.of(cc)] ??= en.of(cc)
 }
 const previous = new WeakMap()
 const han = /[\u3400-\u9fff]/
 const labels = ['placeholder','title','aria-label']
 const localize = text => {
   if (lang!=='en'||!text||!han.test(text)) return text
   const trimmed=text.trim()
   if(trimmed.startsWith('UTC · 自 ')){
     return trimmed.replace(/UTC · 自 (.*?) 起记录 (.*?) 次请求。.*/, 'UTC · $2 requests since $1. PV includes historical data. UV estimates use IP and browser, including automated requests.')
   }
   if(trimmed.endsWith(' 个可展示地区 · 红色越亮访问越多 · 亮边表示近 60 秒有访问')){
     return trimmed.split(' ')[0]+' regions · Red intensity reflects traffic. Outlines indicate activity in the last minute.'
   }
   if(trimmed.endsWith(' 人'))return trimmed.replace(/([\d,]+) 人$/,(_,n)=>n+(n==='1'?' visitor':' visitors'))
   if(Object.hasOwn(words,trimmed))return words[trimmed]
   return text.replace(/([\u3400-\u9fff]+)/g,match=>Object.hasOwn(words,match)?' '+words[match]+' ':match)
     .replaceAll('，',', ').replaceAll('、',', ').replaceAll('。','. ').replaceAll('（',' (').replaceAll('）',')')
     .replaceAll('？','?').replaceAll('：',': ').replace(/ +/g,' ').replace(/ +([,.?])/g,'$1').trim()
 }
 function translate(node,attr) {
   const current = attr?node.getAttribute(attr):node.nodeValue
   if(current==null)return
   const fields=previous.get(node)||{}
   const saved=fields[attr]
   const original=saved&&saved.result===current?saved.original:current
   if(!han.test(original))return
   const result=localize(original)
   fields[attr]={original,result}
   previous.set(node,fields)
   if(current!==result){
     if(attr)node.setAttribute(attr,result)
     else node.nodeValue=result
   }
 }
 function scan(node){
   if(node.nodeType===3){translate(node,'');return}
   if(node.nodeType!==1||node.matches('script,style,pre,code,textarea,[translate=no],#language,#errorSample pre,#networks tbody td:nth-child(2)'))return
   if(node.matches('option')&&!node.hasAttribute('value'))node.value=node.textContent
   for(const attr of labels)if(node.hasAttribute(attr))translate(node,attr)
   for(const child of node.childNodes)scan(child)
 }
 const observer=new MutationObserver(records=>{
   for(const r of records){
     if(r.target.parentElement?.closest('script,style,pre,code,textarea,[translate=no],#language'))continue
     if(r.type==='attributes')translate(r.target,r.attributeName)
     else if(r.type==='characterData')translate(r.target,'')
     else if(!r.target.matches('pre,textarea,code,script,style,[translate=no]'))for(const child of r.addedNodes)scan(child)
   }
 })
 function apply(){
   document.documentElement.lang=lang
   menu.value=lang
   scan(document.documentElement)
 }
 menu.onchange=()=>{
   lang=menu.value
   try{localStorage.setItem('counting.language',lang)}catch{}
   apply()
 }
 window.countingLanguage={text:localize,region(cc){
   const key=zh.of(cc)
   words[key]??=en.of(cc)
   return key
 }}
 apply()
 observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:labels})
 const curtain=document.getElementById('curtain')
 if(!curtain)return
 const root=document.documentElement
 function reveal(){
   document.getElementById('retryLoading')?.remove()
   root.removeAttribute('aria-busy')
   root.classList.remove('loading')
   curtain.setAttribute('aria-hidden','true')
   document.getElementById('dashboard').inert=false
 }
 window.countingReady=()=>requestAnimationFrame(()=>requestAnimationFrame(reveal))
 setTimeout(()=>{
   if(!root.classList.contains('loading'))return
   reveal()
   if(!document.getElementById('loadError')){
     const retry=document.createElement('button')
     retry.id='retryLoading'
     retry.textContent='网络连接超时 · 重新加载'
     retry.onclick=()=>location.reload()
     document.body.append(retry)
   }
 },12000)
})()
