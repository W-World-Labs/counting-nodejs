# Counting · Node.js

[PHP](https://github.com/W-World-Labs/counting-php) · [Node.js](https://github.com/W-World-Labs/counting-nodejs) · [Rust](https://github.com/W-World-Labs/counting-rust)

在网页或 Markdown 中放一张 1×1 透明图片，就能统计访问量、来源和在线趋势。私密报告还可以接收应用错误，按错误类型查看脱敏堆栈。服务自托管，使用 Redis 保存数据。界面为中文，时间使用 UTC。

- **访问分析**　按项目、统计点和来源查看 PV、估算 UV、在线峰值、浏览器与设备。
- **性能监控**　查看请求速率、分阶段耗时和 P50、P95、P99。记录方式与保留范围见 [SECURITY.md](SECURITY.md)。
- **可选离线数据**　安装本地索引后可查看地区、ASN 与网络类型估计。基础计数无需下载地图和 IP 数据库。

![Counting 访问分析](docs/dashboard.png)

## Node.js 本地运行

需要 macOS 或 Linux、Node.js 22 及以上、Redis 6.2 及以上和 OpenSSL。确保 redis-server 与 openssl 在 PATH 中。Windows 可使用 WSL。

```sh
npm ci --ignore-scripts
npm test
npm start
```

浏览器打开 [本地控制台](https://127.0.0.1:8443/)。开发启动器创建自签名证书，浏览器会提示本地证书未被信任。只在确认该地址是自己的本机服务后继续。按 Ctrl+C 结束服务。项目默认绑定本机，Redis 只使用 Unix socket，AOF 每秒刷盘。不要将开发启动器直接暴露到公网。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| PORT | 8443 | 本地 HTTPS 端口 |
| COUNTING_DATA | ~/.counting-local | 私有状态目录，权限 0700 |
| REDIS_SERVER | redis-server | Redis 可执行文件 |

## 在 Passenger 上运行 Node.js

生产环境使用专用 Redis。请先确认主机允许使用 Unix socket，并配置 HTTPS。执行 npm ci --ignore-scripts 后，将应用启动文件设为 src/node/server.cjs，应用根目录不要放在公开网站目录。不要把 npm start 作为生产启动命令。

| 变量 | 设置 |
| --- | --- |
| COUNTING_PASSENGER | 填 1，使用 Passenger 托管的 HTTP 入口。仅用于由可信代理终止 TLS、覆盖 X-Forwarded-Proto 并在 X-Forwarded-For 末尾写入真实客户端地址的环境 |
| COUNTING_ORIGIN | 外部 HTTPS 源，例如 https://stats.example.org，不带尾斜线 |
| COUNTING_DATA | 网站外的私有目录绝对路径，权限 0700 |
| COUNTING_REDIS_SOCKET | 专用 Redis 套接字的绝对路径，默认使用数据目录下的 redis.sock |

仅在新部署的空目录中以服务账号使用 umask 077 和 openssl rand -hex 32 生成 presence.key，放在 COUNTING_DATA 中。仅对专用空库通过 redis-cli -s 指向配置的套接字，执行 SETNX count:r1:ready 1 和 SETNX count:r1:active 1。已有实例使用原 Redis 和密钥。建议启用 AOF 和每秒刷盘。


## 仪表盘与接口

本仓附带构建好的 `src/shared/ui.json`，不含运行配置和访问数据。改动页面、样式或翻译后，在项目根目录运行 `python3 scripts/prepare.py --bundle` 并提交更新后的前端包。Node.js 重启服务以加载变更，Rust 重新编译。界面提供简体中文和英文，切换语言不会重新记录 PV。

| 路径 | 行为 |
| --- | --- |
| `GET /api/data/overview`、`GET /api/data/performance` | 读取首页与性能数据，不增加 PV |
| `GET /api/data/r/{id}` | 报告数据，支持 point、source 和 performance。私密报告需要本站会话 |
| `POST /api/presence` | 同源心跳。前端通过 X-Counting-Tab 传入 32 位小写十六进制随机值，X-Counting-Presence 使用 pulse 或 leave |
| `GET /api/ip`、`GET /api/ip?ip=8.8.8.8` | 查询本次连接或单个公网 IPv4、IPv6。位置和网络类型均为估算。每分钟每来源 60 次、全站 1200 次，超过返回 429 |
| `GET /api/ip/credits` | 离线数据来源和许可 |

首页每 12 秒发送可见心跳，同一浏览器会话的标签页合并，最后一个标签隐藏或离开时下线，断线 36 秒过期。禁用 Cookie 时按 IP 和浏览器估算。图片只按最近 60 秒请求估算活跃量。IP 质量根据 ASN、代理与 VPN 数据提供线索，不能据此认定滥用。

只缓存带哈希的 JS、CSS 和公开地图。不要缓存计数图片、仪表盘文档、报告和 JSON API。应用在发送正常响应前确认 Redis 写入，成功后返回 X-Counting-Id。日志写入失败返回 503。请监控 X-Request-Lost 并检查 Redis 容量。日志流近似保留最近 5 万条。浏览器缓存命中和上游直接拦截的请求不会到达应用。代理日志可能记录查询串，请按需关闭。多个实例共享同一个专用 Redis 和私有数据目录时，沿用已有 presence.key，禁止重复初始化。报告口令可跨站验证，登录 Cookie 限当前主机。

### 可选的全球城市数据

从 [DB-IP City Lite](https://db-ip.com/db/download/ip-to-city-lite) 下载 CSV gzip，设置 ARCHIVE、CSV_SHA1（解压后校验值）和 COUNTING_DATA。用服务账号在私有目录内构建，每月更新时最后替换清单。

```sh
python3 scripts/build_city.py "$ARCHIVE" "$CSV_SHA1" "$COUNTING_DATA/stage"
mv "$COUNTING_DATA"/stage/*.bin "$COUNTING_DATA/"
mv "$COUNTING_DATA/stage/city-index.json" "$COUNTING_DATA/"
rmdir "$COUNTING_DATA/stage"
```

数据经过区间编码与地名去重，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用。展示结果的页面须保留 [IP Geolocation by DB-IP](https://db-ip.com/) 链接。未安装索引时 IP 查询返回 503，首页和图片仍正常计数。

按 [配置指南](docs/SETUP.md) 安装基础地图与网络库。在私有构建目录准备 100000.json 和 [Natural Earth Admin 1](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/) 的 10m GeoJSON（命名为 regions.json）。安装 Shapely 2 后运行项目的 scripts/map_regions.py，将 regions.bin、regions-index.json 一起安装到 COUNTING_DATA。每个统计范围最多保留 1024 个海外行政区与城市计数字段，每项满 3 次才展示。

## 第一个报告

1. 选择「创建报告」，输入标识并决定是否设置密码。可见性在创建后固定。
2. 复制报告中的 HTML 或 Markdown，放进页面。图片本身为 1×1 透明 GIF。
3. 在「打开报告」中输入标识。中国地图与离线网络数据需要另外安装，见[配置说明](docs/SETUP.md)。
4. 在私密报告中可选用「错误遥测」。写入令牌只显示一次。详见[错误接入](docs/ERRORS.md)。

**请先创建私密报告，再嵌入图片。** 未注册的标识首次被请求时会产生公开统计。公开报告允许任何知道链接的人查看。缓存、图片代取、预加载和自动请求都会影响结果。

| 路径 | 功能 |
| --- | --- |
| GET / | 首页分析，刷新计入首页 PV |
| GET /a/{project}.gif | 统计项目图片访问 |
| GET /a/{project}/{point}.gif | 统计命名页面 |
| GET /r/{project} | 查看报告，可用 point 和 source 筛选 |
| GET /performance | 查看当前实例的响应时间和吞吐 |
| POST /error | 提交结构化错误和可选脱敏样本 |

## 嵌入示例

先创建项目，将下方域名和 my-project 换成自己的值。浏览器允许时，服务从 Referer 提取来源域名。来源缺失时归入未提供，来源页面的路径和查询参数不会用于来源分组。

```html
<img src="https://stats.example.org/a/my-project.gif" width="1" height="1" alt="">
```

```markdown
![访问统计](https://stats.example.org/a/my-project/docs.jpg)
```

第二个例子将访问归入 docs 统计点，私密项目需先在报告中创建该点。两种后缀均返回透明 GIF。报告地址为 /r/my-project。访问统计受浏览器缓存、图片代理和自动化请求影响，不代表精确人数。

## 数据边界

服务会记录进入应用的请求元数据，包括 IP、浏览器信息、来源域名和响应耗时。部署前请向访问者说明收集目的与保留范围。报告密码限制读取，Redis 和备份仍需妥善保护。请求流滚动保留约 5 万条。代理或 Web 服务器在应用入口前拒绝的请求无法由此服务记录。Redis 不可用时应检查 503 和 X-Request-Lost，勿将日志视为永久审计档案。

参阅[安全说明](SECURITY.md)、[贡献指南](CONTRIBUTING.md)和[第三方来源](docs/NOTICES.md)。项目自有代码采用 [MIT](LICENSE)。
