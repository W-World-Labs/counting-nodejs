from shapely.geometry import shape
import json
from pathlib import Path as P
rows={}
for item in json.loads(P('natural-earth.json').read_text())['features']:
 a=item['properties']
 code=a['ISO_A2_EH']
 if code=='AQ':continue
 geo=shape(item['geometry']).simplify(.48,preserve_topology=True)
 paths=[]
 for g in getattr(geo,'geoms',[geo]):
  pts=list(dict.fromkeys((round((x+180)*3),round((85-y)*3)) for x,y in g.exterior.coords))
  if len(pts)>2:paths.append('M'+' '.join(str(x)+','+str(y) for x,y in pts)+'Z')
 if paths:rows[code]=rows.get(code,'')+''.join(paths)
for cc,x,y in [('SG',104,1.3),('HK',114,22.4),('MO',113.4,22),('BH',50.5,26),('MT',14.4,36),('MV',73,4),('MU',57,-20),('BB',-59,13),('CY',33,35)]:
 rows.setdefault(cc,'M%d %dh4v4h-4Z'%(int((x+180)*3)-2,int((85-y)*3)-2))
P('map.json').write_text(json.dumps(rows,separators=(',',':')))
print(len(rows),P('map.json').stat().st_size)
