"""Build standalone browser assets. Run in a trusted checkout before deployment."""
from pathlib import Path
from hashlib import sha256
import json
import sys

root = Path(__file__).resolve().parents[1] / 'src'
bundle = '--bundle' in sys.argv or not (root / 'php').is_dir()
files = {}
if not bundle:
    php = root / 'php'
    net = root / 'shared/networks.json'
    classes = json.loads(net.read_bytes())
    if not all(k.isdigit() and v.isascii() and v.isalpha() for k, v in classes.items()):
        raise ValueError('Unexpected ASN category')
    rows = ',\n'.join(f"{int(k)} => '{v}'" for k, v in classes.items())
    (php / 'classes.php').write_text('<?php\nreturn [\n' + rows + '\n];\n')
    ui = php / 'ui'
    ui.mkdir(exist_ok=True)

def write(name, text):
    if bundle:
        files[name] = text
    else:
        (ui/name).write_text(text)

bootstrap = """
(async function(){
 const page=location.pathname.replace(/\\/$/,'')
 const route=page.startsWith('/r/')?page:page==='/performance'?page:'/overview'
 const params=new URLSearchParams(location.search)
 const filters=new URLSearchParams()
 for(const k of ['source','point','performance'])if(params.has(k))filters.set(k,params.get(k))
 const response=await fetch('/api/data'+route+'?'+filters,{cache:'no-store',credentials:'same-origin'})
 if(response.status===401){location.reload();return}
 if(!response.ok)throw Error()
 const payload=await response.json()
"""
end = """
})().catch(()=>{
 const box=document.createElement('p')
 box.setAttribute('role','alert')
 box.textContent='统计暂时不可用，请刷新重试。'
 box.id='loadError'
 document.body.append(box)
 window.countingReady?.()
})
"""
def panels(titles, wide, prefix=''):
    return ''.join(
        f'<section class="{"wide" if i in wide else ""}" aria-busy="true">'
        f'<div class="tabs"><span class="idx">{prefix+str(i) if prefix else str(i).zfill(2)}</span>'
        f'<b>{title}</b></div><div class="pad waiting"></div></section>'
        for i,title in enumerate(titles,1))

def frame(body, screen):
    perf = screen=='performance'
    titles = (['实时吞吐','请求延迟','延迟分布','阶段耗时','瓶颈排序','浏览器链路','处理进程','三栈实测','记录范围']
              if perf else ['实时访问地图','国家与地区','流量识别','历史趋势','访问热力图','访问构成','网络归属 · ASN','接入类型估算','VPN 与代理线索'])
    main = panels(titles, {2,4,8} if perf else {1,4,7})
    body = body.replace('<main id="main"></main>', '<main id="main">'+main+'</main>')
    body = body.replace('id="runtime"></span>', 'id="runtime">__RUNTIME__</span>')
    body = body.replace('id="clock"></small>', 'id="clock">--:--:-- UTC</small>')
    body = body.replace('id="heading">','id="heading">__TITLE__').replace('id="caption">','id="caption">__CAPTION__')
    body = body.replace('<nav id="nav"></nav>', '<nav id="nav">__NAV__</nav>')
    if not perf:
        cards = ''.join(f'<div><small>{label}</small><b>—</b></div>' for label in
                        ['累计 PV','独立访客 UV','今日 PV','今日 UV','自动请求占比'])
        body = body.replace('id="cards"></div>', 'id="cards">'+cards+'</div>')
        body = body.replace('id="channels"  class="row" hidden></div>', 'id="channels" class="row" __CHANNELS__></div>')
        body = body.replace('id="project"></div>', 'id="project">'+panels(['统计点','嵌入','错误遥测'],set(),'P')+'</div>')
    return body

def asset(ext,text,screen):
    content = text.encode()
    name = screen+'-'+sha256(content).hexdigest()[:16]+'.'+ext
    write(name,text)
    return '/assets/'+name

labels = json.loads((root/'web/en.json').read_text())
language = (root/'web/locale.js').read_text().replace('__TRANSLATIONS__',json.dumps(labels,ensure_ascii=False))
lang_url = asset('js',language,'locale')
switch = '<select id="language" aria-label="Language / 语言"><option value="zh-CN">中文</option><option value="en">EN</option></select>'
locale_script = f'<script nonce="__NONCE__" src="{lang_url}"></script>'
write('locale.html',switch+locale_script)

for screen in ('console','performance'):
    raw = (root / 'web' / (screen+'.html')).read_text()
    head, rest = raw.split('<style>',1)
    css, rest = rest.split('</style>',1)
    body, rest = rest.split('<script nonce="__NONCE__">',1)
    js, tail = rest.split('</script>',1)
    js = js.replace('__DATA__','payload').replace('__WORLD__','worldData')
    world = """
 const worldTask=fetch('/world.json').then(r=>r.ok?r.json():{}).catch(()=>({}))
""" if screen=='console' else ''
    source = bootstrap.replace(' const page=',world+' const page=')
    if world:
        source += ' const worldData=await worldTask\n'
    if world:
        js = js.replace('regions.of(cc)', '(window.countingLanguage?.region(cc) || regions.of(cc))')
        js = js.replace("prompt('复制以下内容',text)", "prompt(window.countingLanguage.text('复制以下内容'),text)")
        js = js.replace("!confirm('现有写入令牌将立即失效，继续吗？')", "!confirm(window.countingLanguage.text('现有写入令牌将立即失效，继续吗？'))")
        js = js.replace('\npresence()\nsetInterval', '\nawait presence()\nsetInterval')
    js += '\nwindow.countingReady?.()\n'
    logo = body[body.index('<svg'):body.index('</svg>')+6]
    curtain = '<div id="curtain" role="status" aria-label="加载中"><b>'+logo+'Counting</b><div></div><a href="">重新加载</a></div>'
    body = body.replace('</header>',switch+'</header>')
    body = '<noscript>JavaScript required · 请启用 JavaScript</noscript>'+curtain+'<div id="dashboard" inert>'+body+'</div>'+locale_script
    head = head.replace('<html ',f'<html aria-busy="true" class="loading {screen} __MODE__" ')
    body = frame(body, screen)
    style = asset('css',css+(root/'web/frame.css').read_text(),screen)
    script = asset('js',source+js+end,screen)
    html = head+f'<link rel="stylesheet" href="{style}">'+body
    html += f'<script nonce="__NONCE__" src="{script}"></script>'+tail
    write(screen+'.html',html)

if bundle:
    files['credits.html'] = (root/'web/credits.html').read_text()
    out = root / 'shared/ui.json'
    out.write_text(json.dumps(files,ensure_ascii=False,separators=(',',':')))
