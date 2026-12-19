"""Offline lookup tables derived from DB-IP ASN Lite, CC BY 4.0. Pass a verified CSV gzip."""
import csv,gzip,sys,struct,socket,hashlib,os
from pathlib import Path as P
src=P(sys.argv[1])
if hashlib.sha256(src.read_bytes()).hexdigest()!=sys.argv[2]:
 raise SystemExit('SHA256 mismatch')
with open('as-org.bin','wb') as org,open('as4.bin','wb') as v4,open('as6.bin','wb') as v6:
 org.write(b'\0')
 offsets={}
 prev={4:-1,16:-1}
 for row in csv.reader(gzip.open(src,'rt',encoding='utf8')):
  start,end,number,name=row
  index=16 if ':' in start else 4
  family=socket.AF_INET6 if index==16 else socket.AF_INET
  file=v6 if index==16 else v4
  begin=int.from_bytes(socket.inet_pton(family,start),'big')
  finish=socket.inet_pton(family,end)
  assert prev[index]<begin<=int.from_bytes(finish,'big')
  if prev[index]+1<begin:file.write((begin-1).to_bytes(index,'big')+bytes(4))
  prev[index]=int.from_bytes(finish,'big')
  assert number.isdigit()
  if number not in offsets:
   offsets[number]=org.tell()
   label=('AS'+number+' '+(' '.join(name.split()).replace('|',' ')[:72])).encode()
   assert len(label)<256
   org.write(bytes([len(label)])+label)
  file.write(finish+struct.pack('>I',offsets[number]))
 for f,n in [(v4,4),(v6,16)]:
  if prev[n]<(1<<(n*8))-1:f.write(bytes([255])*n+bytes(4))
 print('networks',len(offsets))
for f in ['as4.bin','as6.bin','as-org.bin']:
 b=P(f).read_bytes();print(f,len(b),hashlib.sha256(b).hexdigest())
