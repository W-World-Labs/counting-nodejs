import ipaddress as ip, os, time, json, struct, urllib.request, ssl, sys, fcntl, tempfile, shutil
from pathlib import Path
os.umask(0o077)
os.chdir(os.environ['COUNTING_DATA'])
state = os.stat('.')
if state.st_uid != os.getuid() or state.st_mode & 0o077:
 raise SystemExit('Use a private directory owned by this user (0700)')
lock=open('refresh23.lock','a')
fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
now=int(time.time())
local='--fixture' in sys.argv
def atomic(name,data):
 with tempfile.NamedTemporaryFile(dir='.',delete=False) as f:
  f.write(data);f.flush();os.fsync(f.fileno())
 os.replace(f.name,name)
def check(ok):
 if not ok:raise ValueError('validation')
class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*args):return None
def get(name,url):
 if local:return Path(name).read_bytes()
 with urllib.request.build_opener(NoRedirect).open(url,timeout=35) as f:
  raw=f.read(24000001)
  check(f.status==200 and 0<len(raw)<24000001)
  return raw
def merge(rows):
 out=[]
 for a,b in sorted(set(rows)):
  if out and a<=out[-1][1]+1:out[-1][1]=max(b,out[-1][1])
  else:out.append([a,b])
 return out
def build():
 cache=Path('relay23.json')
 data=json.loads(cache.read_text()) if cache.exists() else {}
 if now-data.get('ts',0)>86400:
  try:
   r={4:[],6:[]}
   raw=get('apple.csv','https://mask-api.icloud.com/egress-ip-ranges.csv')
   for line in raw.splitlines():
    net=ip.ip_network(line.split(b',',1)[0].decode())
    check(net.prefixlen>=(16 if net.version==4 else 28))
    r[net.version].append((int(net.network_address),int(net.broadcast_address)))
   data={'ts':now,'4':merge(r[4]),'6':merge(r[6])}
   check(len(data['4'])>100 and len(data['6'])>100)
   atomic(str(cache),json.dumps(data).encode())
  except Exception:
   if not cache.exists():raise
   data=json.loads(cache.read_text())
 check(now-data['ts']<7*86400)
 proxy={4:set(),6:set()}
 src='https://raw.githubusercontent.com/'
 for row in json.loads(get('proxies',src+'monosans/proxy-list/main/proxies.json').decode()):
  addr=ip.ip_address(row['exit_ip'])
  if addr.is_global:proxy[addr.version].add(int(addr))
 meta={'updated':now,'apple':data['ts'],'proxy':sum(map(len,proxy.values()))}
 check(100<=meta['proxy']<=150000)
 body=bytearray()
 for v in [4,6]:
  vpn=[]
  for raw in get('vpn'+str(v),src+'X4BNet/lists_vpn/main/output/vpn/ipv'+str(v)+'.txt').splitlines():
   if not raw.strip():continue
   net=ip.ip_network(raw.decode().strip())
   check(net.version==v and net.is_global and net.prefixlen>=(14 if v==4 else 26))
   vpn.append((int(net.network_address),int(net.broadcast_address)))
  check((3000 if v==4 else 100)<=len(vpn)<=100000)
  meta['vpn'+str(v)]=len(vpn)
  changes=[]
  for signal,ranges in enumerate([merge(vpn),[(x,x) for x in proxy[v]],data[str(v)]],1):
   for a,b in ranges:changes.extend([(a,signal,1),(b+1,signal,-1)])
  counts=[1,0,0,0];last=0;start=0;off=1024+len(body);size=4 if v==4 else 16
  for x,k,d in sorted(changes):
   counts[k]+=d
   new=max(i for i,c in enumerate(counts) if c)
   if new!=last:
    if last and start<x:body.extend(start.to_bytes(size,'big')+(x-1).to_bytes(size,'big')+bytes([last]))
    start=x;last=new
  meta[str(v)]=[off,(1024+len(body)-off)//(2*size+1)]
 check(len(body)<8000000)
 out=Path('signals23.bin')
 if out.exists():
  old=json.loads(out.read_bytes()[:1024].decode())
  for k in ['vpn4','vpn6']:check(old[k]*0.65<=meta[k]<=old[k]*1.7)
  shutil.copyfile(str(out),'previous23.tmp');os.replace('previous23.tmp','previous23.bin')
 atomic(str(out),json.dumps(meta,separators=(',',':')).encode().ljust(1024)+body)
 return meta
try:
 meta=build()
 atomic('refresh23.status',json.dumps(meta).encode())
except Exception as e:
 atomic('refresh23.status',json.dumps({'failed':now,'error':type(e).__name__,'line':__import__('traceback').extract_tb(sys.exc_info()[2])[-1].lineno}).encode())
 sys.exit(1)
