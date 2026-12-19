"""Build per-country SVG paths from Natural Earth Admin 1 (10m) for the PHP dashboard."""
import json
import math
import re
from pathlib import Path
from shapely.geometry import shape, Point

china = shape(json.loads(Path('100000.json').read_bytes())['features'][0]['geometry']).buffer(0)
assert china.contains(Point(121, 24))
groups = {}
for feature in json.loads(Path('regions.json').read_bytes())['features']:
    props = feature['properties']
    cc = props['iso_a2']
    if not re.fullmatch('[A-Z]{2}', cc or '') or cc in ('CN','HK','TW','MO'):
        continue
    name = props.get('name_en') or props['name']
    if not name or not feature['geometry']:
        continue
    geom = shape(feature['geometry']).buffer(0)
    if geom.intersects(china):
        geom = geom.difference(china)
    if geom.is_empty:
        continue
    aliases = [props.get(k) for k in ('name','name_en','name_alt','name_local')]
    groups.setdefault(cc, []).append((name, list(dict.fromkeys(filter(None,aliases))), geom))

def polygons(g):
    if g.geom_type == 'Polygon':
        yield g
    elif hasattr(g,'geoms'):
        for part in g.geoms:
            yield from polygons(part)

index = {}
with Path('regions.bin').open('wb') as out:
    for cc, items in sorted(groups.items()):
        parts = [(i,p) for i,(_,_,g) in enumerate(items) for p in polygons(g)]
        if not parts:
            continue
        # Wrap around the largest landmass to keep dateline islands together.
        center = max(parts, key=lambda pair:pair[1].area)[1].centroid.x
        def shift(p):
            return 360 * round((center-p.centroid.x)/360)
        west = min(p.bounds[0]+shift(p) for i,p in parts)
        east = max(p.bounds[2]+shift(p) for i,p in parts)
        south = min(p.bounds[1] for i,p in parts)
        north = max(p.bounds[3] for i,p in parts)
        cos = max(.25,math.cos(math.radians((north+south)/2)))
        scale = 1600/max((east-west)*cos,north-south)
        rows = [[name,aliases,''] for name,aliases,g in items]
        for i,p in parts:
            dx = shift(p)-west
            poly = p.simplify(1/scale, preserve_topology=True)
            for ring in (poly.exterior,*poly.interiors):
                coords = list(dict.fromkeys((round((x+dx)*scale*cos),round((north-y)*scale)) for x,y in ring.coords))
                if len(coords)<3:
                    continue
                x,y = coords[0]
                path = f'M{x} {y}l'
                for a,b in coords[1:]:
                    path += f'{a-x} {b-y} '
                    x,y = a,b
                rows[i][2] += path+'Z'
        box = [-12,-12,round((east-west)*scale*cos)+24,round((north-south)*scale)+24]
        data = json.dumps([box,rows],ensure_ascii=False,separators=(',',':')).encode()
        index[cc] = [out.tell(),len(data)]
        out.write(data)
assert len(index)>180 and 'US' in index and 'CN' not in index
Path('regions-index.json').write_text(json.dumps(index))
print(len(index),sum(map(len,groups.values())),Path('regions.bin').stat().st_size)
