"""Build a sharded DB-IP City Lite lookup index from a verified CSV gzip."""
import argparse
import csv
import gzip
import hashlib
import json
import os
import socket
import struct
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('archive', type=Path)
parser.add_argument('sha1', help='publisher checksum of the uncompressed CSV')
parser.add_argument('output', type=Path, help='new private staging directory')
args = parser.parse_args()
os.umask(0o077)
digest = hashlib.sha1()
with gzip.open(args.archive, 'rb') as raw:
    for chunk in iter(lambda: raw.read(1024 * 1024), b''):
        digest.update(chunk)
if digest.hexdigest() != args.sha1.lower():
    raise SystemExit('CSV checksum mismatch')
args.output.mkdir(mode=0o700)
prefix = 'city-' + digest.hexdigest()[:12]
meta = {'prefix': prefix, '4': [], '6': []}
labels = {}
size = 0
for_ver = {4: bytearray(), 6: bytearray()}
next_ip = {4: 0, 6: 0}

def flush(ver):
    buf = for_ver[ver]
    if buf:
        parts = meta[str(ver)]
        path = args.output / f'{prefix}-{ver}-{len(parts)}.bin'
        path.write_bytes(buf)
        width = 4 if ver == 4 else 16
        parts.append([buf[-width-4:-4].hex(), len(buf)])
        buf.clear()

with gzip.open(args.archive, 'rt', encoding='utf-8', newline='') as csvfile, \
     (args.output / (prefix + '-labels.bin')).open('wb') as out:
    for n, record in enumerate(csv.reader(csvfile), 1):
        start, end, continent, country, region, city, lat, lon = record
        ver = 6 if ':' in start else 4
        af = socket.AF_INET6 if ver == 6 else socket.AF_INET
        a, b = socket.inet_pton(af, start), socket.inet_pton(af, end)
        if int.from_bytes(a, 'big') != next_ip[ver] or b < a:
            raise ValueError(f'Incomplete or overlapping range at row {n}')
        next_ip[ver] = int.from_bytes(b, 'big') + 1
        key = (continent, country, region, city)
        if key not in labels:
            data = json.dumps(key, ensure_ascii=False, separators=(',', ':')).encode()
            labels[key] = size
            out.write(struct.pack('>H', len(data)) + data)
            size += 2 + len(data)
        buf = for_ver[ver]
        buf.extend(b)
        buf.extend(struct.pack('>I', labels[key]))
        if len(buf) >= 4500000:
            flush(ver)
if next_ip != {4: 1 << 32, 6: 1 << 128}:
    raise ValueError('Missing trailing address ranges')
for v in (4, 6):
    flush(v)
meta['records'] = n
(args.output / 'city-index.json').write_text(json.dumps(meta))
print(n, 'ranges,', len(labels), 'locations,', size, 'dictionary bytes')
