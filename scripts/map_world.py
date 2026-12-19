from shapely.geometry import shape,Point
from pathlib import Path as P
import json
areas=json.loads(P('100000_full.json').read_text())['features']
assert len(areas)==35 and any(a['properties']['name']=='台湾省' for a in areas)
cn=shape(json.loads(P('100000.json').read_text())['features'][0]['geometry']).buffer(0)
assert cn.contains(Point(121,24))
def paths(geom,tol,scale):
 out=[]
 for g in getattr(geom,'geoms',[geom]):
  if g.geom_type!='Polygon':continue
  p=g.simplify(tol,preserve_topology=True)
  pts=list(dict.fromkeys((round((x+180)*3*scale),round((85-y)*3*scale)) for x,y in p.exterior.coords))
  if len(pts)<3:continue
  x,y=pts[0];s='M%d %dl'%(x,y)
  for u,v in pts[1:]:
   s+='%d %d '%(u-x,v-y);x,y=u,v
  out.append(s+'Z')
 return ''.join(out)
world=json.loads(P('map.json').read_text())
for k in ['CN','HK','TW','MO']:world.pop(k,None)
for f in json.loads(P('natural-earth.json').read_text())['features']:
 cc=f['properties']['ISO_A2_EH']
 if cc in ['IN','PK','BT','NP','MM','VN','LA','KG','KZ','TJ','AF','MN','KP','RU']:
  world[cc]=paths(shape(f['geometry']).buffer(0).difference(cn),.15,10)
world['CN']=paths(cn,.065,100)
P('world.json').write_text(json.dumps(world,separators=(',',':')))
print(len(world),len(world['CN']))
