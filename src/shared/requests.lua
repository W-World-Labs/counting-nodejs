redis.replicate_commands()
local p='count:r1:'
local c=redis.call
local op,k,a,b,d,e=unpack(ARGV)
local function out(x) return cjson.encode(x) end
local function total(key) return tonumber(c('HGET',p..'counts',key) or '0') end
local function digest(tag) return c('HGET',p..'reports',tag) or '' end
local function trace(stack,kind,val)
 local name=p..'perf:'..stack..':'..kind
 c('LPUSH',name,val)
 c('LTRIM',name,0,255)
 c('EXPIRE',name,604800)
end
local function record()
 c('XADD',p..'requests','MAXLEN','~','50000','*','v',b)
 local sec=tonumber(c('TIME')[1])
 local slot=p..'rate:'..k..':'..math.floor(sec/10)
 if c('INCR',slot)==1 then c('EXPIRE',slot,90) end
 local tag=string.match(a,'^(image:[^:]+):~')
 if tag then trace(k,tag,d);trace(k,'image',d) else trace(k,a,d) end
end
if op=='log' then record();return '1' end
if not c('GET',p..'ready') then return redis.error_reply('NOTREADY') end
if op=='issue' or op=='revoke' then
 if digest(k)=='' or c('GET',p..'grant:'..a)~=k then return '403' end
 if op=='issue' then c('HSET',p..'telemetry',k,b) else c('HDEL',p..'telemetry',k) end
 return '200'
end
local function errors(tag)
 local z=p..'errors:'..tag
 local rows=c('ZREVRANGE',z,0,99,'WITHSCORES')
 local groups={}
 for i=1,#rows,2 do table.insert(groups,{rows[i],tonumber(rows[i+1]),tonumber(c('HGET',z..':time',rows[i]))}) end
 return {enabled=c('HEXISTS',p..'telemetry',tag),groups=groups}
end
if op=='sample' then
 if digest(k)=='' or c('GET',p..'grant:'..a)~=k then return out({error=403}) end
 local z=p..'errors:'..k
 if not c('ZSCORE',z,b) then return out({error=404}) end
 return c('GET',z..':sample:'..b) or out({error=404})
end
if op=='event' then
 if c('HGET',p..'telemetry',k)~=a then return '403' end
 local ts=tonumber(c('TIME')[1])
 local z=p..'errors:'..k
 local function over(key,n)
  local x=c('INCR',key)
  if x==1 then c('EXPIRE',key,60) end
  return x>n
 end
 if over(z..':peer:'..d,30) or over(z..':limit',300) then return '429' end
 if not c('ZSCORE',z,b) and c('ZCARD',z)>=100 then return '429' end
 if e and e~='' then
  local sample=cjson.decode(e)
  sample.at=ts
  c('SET',z..':sample:'..b,out(sample),'EX',604800)
 end
 c('ZINCRBY',z,1,b)
 c('HSET',z..':time',b,ts)
 c('EXPIRE',z,2592000)
 c('EXPIRE',z..':time',2592000)
 return '202'
end
if op=='cached' then return out(c('GET',p..'homecache') or '')  end
if op=='cache' then c('SET',p..'homecache',k,'EX',1); return '1' end
if op=='snapshot' then return out({count=total('@'),rows=c('HGETALL',p..'groups:@')}) end
if op=='read' then return out(total('@')) end
if op=='digest' then return out(digest(k)) end
if op=='grant' then c('SET',p..'grant:'..a,k,'EX',1800); return '1' end
if op=='lock' then
 if c('GET',p..'grant:'..a)==k then c('DEL',p..'grant:'..a) end
 return '1'
end
if op=='limit' then
 local n=c('INCR',p..'limit:'..k)
 if n==1 then c('EXPIRE',p..'limit:'..k,301) end
 return out(n)
end
if op=='create' then
 if not c('GET',p..'active') then return redis.error_reply('MIGRATING') end
 if total(k)>0 then return '0' end
 return out(c('HSETNX',p..'reports',k,a))
end
if op=='rates' then
 local t=math.floor(tonumber(c('TIME')[1])/10)
 local rates={}
 for _,stack in ipairs({'A','B','C'}) do
  local n=0
  for i=1,6 do n=n+tonumber(c('GET',p..'rate:'..stack..':'..(t-i)) or 0) end
  rates[stack]=n
 end
 return out(rates)
end
if op=='profile' then return out(c('LRANGE',p..'perf:'..k..':'..a,0,255)) end
-- Record peaks inside the same script as the heartbeat or image write.
local function series(scope,dims,member)
 local key=p..'v2:'..scope
 local ts=tonumber(c('TIME')[1])
 if c('HINCRBY',key,'pv',1)==1 then c('HSET',key,'start',ts) end
 local network=dims.asn or ''
 local z=p..'as:'..scope
 c('HINCRBY',key,'networkPV',1)
 if network=='' then c('HINCRBY',key,'unmapped',1)
 elseif c('ZSCORE',z,network) or c('ZCARD',z)<512 then c('ZINCRBY',z,1,network) end
 c('HINCRBY',key,'access:'..(dims.access or 'unknown'),1)
 c('HINCRBY',key,'exit:'..(dims.exit or 'none'),1)
 local prov,city=string.match(dims.locality or '','^([^|]+)|([^|]*)$')
 if prov then
  c('HINCRBY',key,'province:'..prov,1)
  if city~='' then c('HINCRBY',key,'town:'..prov..'|'..city,1) end
 end
 local cc,area,place=string.match(dims.locality or '','^([A-Z][A-Z])|([^|]+)|([^|]*)$')
 if cc and cc==dims.country then
  local function add(field)
   if c('HEXISTS',key,field)==1 or tonumber(c('HGET',key,'areaFields') or 0)<1024 then
    if c('HINCRBY',key,field,1)==1 then c('HINCRBY',key,'areaFields',1) end
   end
  end
  add('area:'..cc..'|'..area)
  if place~='' then add('place:'..cc..'|'..area..'|'..place) end
 end
 local cat=dims.traffic or 'unknown'
 local auto=(cat=='bot' or cat=='proxy' or cat=='prefetch') and 1 or 0
 c('HINCRBY',key,'class:'..cat,1)
 c('HINCRBY',key,'heat:'..dims.weekday..':'..dims.hour,1)
 if member and member~='' then
  c('PFADD',p..'uv:'..scope,member)
  local today=p..'today:'..scope..':'..dims.day
  if c('PFADD',today,member)==1 and c('TTL',today)<0 then c('EXPIRE',today,172800) end
 end
 local function bucket(unit,seq,limit,label)
  local slot=unit..(seq%limit)
  local old,v,r=string.match(c('HGET',key,slot) or '|0|0','^([^|]*)|(%d+)|(%d+)$')
  if old~=label then v=0;r=0 end
  c('HSET',key,slot,label..'|'..(v+1)..'|'..(r+auto))
 end
 bucket('h',tonumber(dims.hour),24,dims.day..'T'..dims.hour)
 bucket('d',math.floor(ts/86400),30,dims.day)
 bucket('m',tonumber(string.sub(dims.day,6,7)),12,string.sub(dims.day,1,7))
 if string.match(dims.country,'^[A-Z][A-Z]$') and dims.country~='ZZ' then
  c('HINCRBY',key,'geo:'..dims.country,1)
  c('HSET',key,'seen:'..dims.country,ts)
 end
end
local function metrics(scope)
 local raw=c('HGETALL',p..'v2:'..scope)
 local t={area={},place={},province={},town={},access={},exit={},heat={},traffic={},history={},countries={},recent={},uv=c('PFCOUNT',p..'uv:'..scope),pv=0}
 local ts=tonumber(c('TIME')[1])
 local latest=''
 local geo,seen={},{}
 for i=1,#raw,2 do
  local key,value=raw[i],raw[i+1]
  local prefix,name=string.match(key,'^(%a+):(.+)$')
  if prefix=='province' or prefix=='town' or prefix=='area' or prefix=='place' then
   if tonumber(value)>=3 then t[prefix][name]=tonumber(value) end
  elseif prefix=='access' or prefix=='exit' then t[prefix][name]=tonumber(value)
  elseif prefix=='heat' then t.heat[name]=tonumber(value)
  elseif prefix=='class' then t.traffic[name]=tonumber(value)
  elseif prefix=='geo' then geo[name]=tonumber(value)
  elseif prefix=='seen' then seen[name]=tonumber(value)
  elseif key=='start' or key=='pv' then t[key]=tonumber(value)
  elseif string.match(key,'^[hdm]%d+$') then
   local date,n,r=string.match(value,'^([^|]+)|(%d+)|(%d+)$')
   t.history[date]={tonumber(n),tonumber(r)}
   if #date==10 and date>latest then latest=date end
  end
 end
 for cc,v in pairs(geo) do
  if v>=3 then
   t.countries[cc]=v
   if (seen[cc] or 0)>ts-60 then t.recent[cc]=1 end
  end
 end
 local z=p..'as:'..scope
 t.networks=c('ZREVRANGEBYSCORE',z,'+inf',3,'WITHSCORES','LIMIT',0,50)
 t.networkPV=tonumber(c('HGET',p..'v2:'..scope,'networkPV') or 0)
 t.unmapped=tonumber(c('HGET',p..'v2:'..scope,'unmapped') or 0)
 t.latest=latest
 t.dayUV=c('PFCOUNT',p..'today:'..scope..':'..latest)
 t.total=total(scope)
 t.now=ts
 return t
end
local function pointKey(tag,point)
 return point=='' and tag or tag..':!'..point
end
local function registered(tag,point)
 return c('HGET',p..'points:'..tag,point)
end
local function addPoint(tag,point)
 local h=p..'points:'..tag
 if c('HLEN',h)>=64 then return 429 end
 c('HSET',h,point,1)
 return 200
end
if op=='manage' then
 local secret=digest(k)~=''
 if secret and c('GET',p..'grant:'..b)~=k then return '401' end
 if not secret and c('HEXISTS',p..'reports',k)==0 and total(k)==0 then return '404' end
 if not string.match(a,'^[%w_%-]+$') or #a>48 then return '400' end
 if d=='add' then
  if registered(k,a) then return '409' end
  return out(addPoint(k,a))
 end
 if not secret then return '403' end
 if not registered(k,a) then return '404' end
 if d~='pause' and d~='resume' then return '400' end
 c('HSET',p..'points:'..k,a,d=='pause' and '0' or '1')
 return '200'
end
local function points(tag)
 local list=c('HGETALL',p..'points:'..tag)
 local result={}
 for i=1,#list,2 do
  local name=list[i]
  local scope=pointKey(tag,name)
  table.insert(result,{name,total(scope),tonumber(list[i+1]),c('PFCOUNT',p..'uv:'..scope)})
 end
 return result
end
local function online(scope,member,readback)
 local key=p..'live:'..scope
 local tm=c('TIME')
 local now=tm[1]*1000+math.floor(tm[2]/1000)
 local minute=math.floor(now/60000)
 local start=c('GET',p..'trendStart')
 if not start then start=now;c('SET',p..'trendStart',now) end
 c('ZREMRANGEBYSCORE',key,'-inf',now-60000)
 local writing=member and member~=''
 if writing then
  c('ZADD',key,now,member)
  c('EXPIRE',key,61)
 end
 local n=c('ZCARD',key)
 local history=p..'minutes:'..scope
 local peaks=p..'peaks'
 local peak,stamp=string.match(c('HGET',peaks,scope) or '0:0','^(%d+):(%d+)$')
 peak=tonumber(peak)
 if n>peak then
  peak=n;stamp=now
  c('HSET',peaks,scope,peak..':'..now)
 end
 -- One extra slot holds the members still present at the next minute boundary.
 local function remember(m,value)
  if value<=0 then return end
  local slot=m%1441
  local t,v=string.match(c('HGET',history,slot) or '0:0','^(%d+):(%d+)$')
  if tonumber(t)~=m or tonumber(v)<value then
   c('HSET',history,slot,m..':'..value)
   c('EXPIRE',history,86520)
  end
 end
 if n>0 then
  remember(minute,n)
  if scope~='@' then remember(minute+1,c('ZCOUNT',key,'('..(minute*60000),'+inf')) end
 end
 if not readback then return end
 return out({online=n,peak=peak,peakAt=tonumber(stamp),now=now,since=tonumber(start),insights=metrics(scope),minutes=c('HVALS',history)})
end
if op=='visible' then
 local t=c('TIME')
 local now=t[1]*1000+math.floor(t[2]/1000)
 local tabs=p..'tabs:'..k
 -- Positive scores are visible tabs. Negative scores prevent a late pulse
 -- from resurrecting a closed tab. Every visible interval gets a fresh ID.
 c('ZREMRANGEBYSCORE',tabs,0,now-36000)
 c('ZREMRANGEBYSCORE',tabs,36000-now,-1)
 local old=tonumber(c('ZSCORE',tabs,a))
 if old or c('ZCARD',tabs)<64 then
  if b=='leave' then c('ZADD',tabs,-now,a)
  elseif not old or old>0 then c('ZADD',tabs,now,a) end
 end
 c('EXPIRE',tabs,37)
 local last=tonumber(c('ZREVRANGE',tabs,0,0,'WITHSCORES')[2])
 local key=p..'live:@'
 if last and last>0 then
  -- Other clients use a 60 s window. Align this member's deadline to 36 s.
  c('ZADD',key,last-24000,k)
  c('EXPIRE',key,61)
 else c('ZREM',key,k) end
 if b=='leave' then return '1' end
 return online('@','',true)
end
if op=='pulse' then return online('@',k,true) end
if op=='hit' or op=='pixel' then
 local dims=cjson.decode(op=='pixel' and e or b)
 local member=op=='pixel' and ARGV[7] or d
 local function bump(key)
  local g=p..'groups:'..key
  for label,v in pairs(dims) do if label~='locality' and label~='asn' and label~='access' and label~='exit' then c('HINCRBY',g,label..'|'..v,1) end end
  series(key,dims,member)
  return c('HINCRBY',p..'counts',key,1)
 end
 if op=='pixel' then
  local tag,ref=string.match(a,'^image:([%w_%-]+):~([%w%.%-]+)$')
  local point=ARGV[8] or ''
  if not tag or not ref then return redis.error_reply('BADIMAGE') end
  local function reject(status)
   local log=cjson.decode(b)
   log.status=status;log.bytes=0
   b=cjson.encode(log)
   local tr=cjson.decode(d);tr.status=status;d=cjson.encode(tr)
   a='other'
   record()
   return out(status)
  end
  if total(tag)==0 and c('HEXISTS',p..'reports',tag)==0 then
   local guard=p..'auto:'..ARGV[9]
   local created=c('INCR',guard)
   if created==1 then c('EXPIRE',guard,300) end
   if created>40 then return reject(429) end
  end
  if point~='' then
   local state=registered(tag,point)
   if not state then
    if digest(tag)~='' then return reject(404) end
    if addPoint(tag,point)~=200 then return reject(429) end
   elseif state=='0' then return reject(410) end
  end
  local function update(base)
   bump(base)
   online(base,member)
   local refs=p..'refs:'..base
   local source=ref
   if ref~='none' and not c('ZSCORE',refs,ref) and c('ZCARD',refs)>=128 then source='_other' end
   c('ZINCRBY',refs,1,source)
   if source~='_other' then
    local channel=base..':~'..source
    bump(channel)
    online(channel,member)
    trace(k,'image:'..channel,d)
   end
  end
  record()
  update(tag)
  if point~='' then
   local scope=pointKey(tag,point)
   update(scope)
   trace(k,'image:'..scope,d)
  end
  return '200'
 end
 if k~='@' then return redis.error_reply('BADHIT') end
 local n=bump('@')
 if ARGV[6]=='shell' then return out({count=n}) end
 return out({count=n,rows=c('HGETALL',p..'groups:@')})
end
if op=='report' or op=='live' then
 local secret=digest(k)~=''
 if secret and c('GET',p..'grant:'..b)~=k then return out({error=401}) end
 local point=d or ''
 if point~='' and not registered(k,point) then return out({error=404}) end
 local base=pointKey(k,point)
 local scope=a=='' and base or base..':~'..a
 local n=total(scope)
 if a~='' and a~='none' and n<3 then return out({error=404}) end
 if op=='live' then return online(scope,nil,true) end
 local refs={}
 local none=total(base..':~none')
 if none>0 then table.insert(refs,{'none',none}) end
 local z=p..'refs:'..base
 local top=c('ZREVRANGEBYSCORE',z,'+inf',3,'WITHSCORES','LIMIT',0,101)
 for i=1,#top,2 do
  if top[i]~='none' and top[i]~='_other' and #refs<(none>0 and 101 or 100) then table.insert(refs,{top[i],tonumber(top[i+1])}) end
 end
 local low=c('ZCOUNT',z,1,1)+2*c('ZCOUNT',z,2,2)
 if none<3 then low=low-none end
 return out({count=n,allCount=total(base),projectCount=total(k),telemetry=secret and errors(k) or nil,points=points(k),point=point,overflow=tonumber(c('ZSCORE',z,'_other') or '0'),low=low,refs=refs,untagged=tonumber(c('HGET',p..'history',base) or '0'),rows=c('HGETALL',p..'groups:'..scope),protected=secret})
end
return redis.error_reply('BADOP')
