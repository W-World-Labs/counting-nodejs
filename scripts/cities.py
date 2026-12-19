import os,sys,json,time,struct,gzip,urllib.request,fcntl,tempfile,hashlib,re,ipaddress,traceback,shutil
from pathlib import Path as P
os.chdir(os.environ['COUNTING_DATA'])
state = os.stat('.')
if state.st_uid != os.getuid() or state.st_mode & 0o077:
 raise SystemExit('Use a private directory owned by this user (0700)')
os.umask(0o077)
lock=open('cities24.lock','a')
fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
now=int(time.time())
fixture='--fixture' in sys.argv
def write(path,data):
 with tempfile.NamedTemporaryFile(dir='.',delete=False) as f:
  f.write(data);f.flush();os.fsync(f.fileno())
 os.replace(f.name,path)
def check(x):
 if not x:raise ValueError('validation')
class Reject(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*args):return None
def build():
 dst=P('cities24.bin')
 old=json.loads(dst.read_bytes()[:1024]) if dst.exists() else {}
 if not fixture and now-old.get('updated',0)<3600:return
 meta={'updated':now}
 body=bytearray();labels={};provs=set()
 names='北京 天津 河北 山西 内蒙古 辽宁 吉林 黑龙江 上海 江苏 浙江 安徽 福建 江西 山东 河南 湖北 湖南 广东 广西 海南 重庆 四川 贵州 云南 西藏 陕西 甘肃 青海 宁夏 新疆 台湾 香港 澳门'.split()
 for v in [4,6]:
  size=4 if v==4 else 16
  sha=hashlib.sha256()
  if fixture:f=gzip.open('cn.gz','rb')
  else:
   url='https://raw.githubusercontent.com/lionsoul2014/ip2region/master/data/ipv%d_source.txt'%v
   f=urllib.request.build_opener(Reject).open(url,timeout=60)
  n=0;offset=len(body)+1024;end=-1
  with f:
   for raw in f:
    n+=len(raw);check(n<=180000000 and len(raw)<2048)
    sha.update(raw)
    if fixture:
     if raw[:1]!=str(v).encode():continue
     raw=raw[2:]
    if not raw.rstrip().endswith((b'|CN',b'|HK',b'|MO',b'|TW')):continue
    a,b,country,prov,city,isp,cc=raw.decode().strip().split('|')
    province=next((x for x in names if prov.startswith(x)),None)
    if not province:continue
    if not re.fullmatch('[一-鿿·]{2,23}',city):city=''
    if province in ('北京','天津','上海','重庆') and not city:city=province+'市'
    provs.add(province)
    key=(province,city)
    value=labels.setdefault(key,len(labels))
    lo=ipaddress.ip_address(a);hi=ipaddress.ip_address(b)
    check(lo.version==hi.version==v and lo<=hi and int(lo)>end)
    end=int(hi)
    body.extend(lo.packed+hi.packed+struct.pack('>H',value))
   if not fixture:check(n==int(f.headers.get('Content-Length',n)) and n>10000000)
  count=(1024+len(body)-offset)//(2*size+2)
  check(1000<count<700000 and count>=old.get(str(v),[0,0])[1]*.7)
  meta[str(v)]=[offset,count,sha.hexdigest()[:16]]
 check(len(provs)==34 and 200<len(labels)<4000 and len(body)<24000000)
 meta['provinces']=len(provs);meta['cities']=sum(bool(y) for x,y in labels);meta['dict']=1024+len(body)
 for x,y in labels:
  label=(x+'|'+y).encode()
  check(len(label)<=96)
  body.extend(label.ljust(96,b'\0'))
 if dst.exists():
  shutil.copyfile(str(dst),'cities24.tmp');os.replace('cities24.tmp','cities24.previous')
 write(str(dst),json.dumps(meta).encode().ljust(1024)+body)
 write('cities24.status',json.dumps(meta).encode())
try:build()
except Exception as e:
 write('cities24.status',json.dumps(dict(failed=now,error=type(e).__name__,line=traceback.extract_tb(sys.exc_info()[2])[-1].lineno)).encode())
 sys.exit(1)
