import json
from pathlib import Path as P
from shapely.geometry import shape
def group(geo,tol):
 parts=[]
 for g in getattr(geo,'geoms',[geo]):
  pts=list(dict.fromkeys((round((x-73)*100),round((54-y)*100)) for x,y in g.simplify(tol,preserve_topology=True).exterior.coords))
  if len(pts)<3:continue
  x,y=pts[0];s='M%d %dl'%(x,y)
  for a,b in pts[1:]:
   s+='%d %d '%(a-x,b-y)
   x,y=a,b
  parts.append(s+'Z')
 return ''.join(parts)
def item(f,tol):
 g=shape(f['geometry'])
 a,b,c,d=g.bounds
 return [f['properties']['name'],group(g,tol),[round((a-73)*100)-12,round((54-d)*100)-12,round((c-a)*100)+24,round((d-b)*100)+24]]
out={}
for f in json.load(open('100000_full.json'))['features']:
 name=f['properties']['name']
 key=name[:2] if not name.startswith(('黑龙江','内蒙古')) else name[:3]
 path=P(str(f['properties']['adcode'])+'.json')
 children=[item(x,.025)[:2] for x in json.loads(path.read_text())['features']] if path.exists() else []
 out[key]=item(f,.035)+[children]
assert len(out)==35 and '台湾' in out
print(sum(len(x[3]) for x in out.values()))
P('atlas.json').write_text(json.dumps(out,ensure_ascii=False,separators=(',',':')))
