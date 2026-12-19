# 自托管配置

Redis、私钥、会话密钥与索引保存在源码树以外。Node.js 开发启动器默认容量为 256 MiB，采用 noeviction。请监控内存、写入错误和磁盘余量，容量耗尽后会拒绝写入。不要将生产数据复制到开发环境。定期演练 AOF 和密钥的恢复。

## 可选离线数据

基础统计可以无索引运行。先核对[来源与使用条件](NOTICES.md)。在独立临时目录构建，校验输出后将文件安装到 COUNTING_DATA，重启服务。仅安装可信来源的数据，切勿将下载目录指向源码或网站根目录。

| 能力 | 构建步骤 |
| --- | --- |
| 国家 | 在空目录执行 python3 scripts/build_geo.py，从标准输入提供解压后的 DB-IP Country Lite CSV，生成 country4.bin 与 country6.bin |
| ASN | 用 Python 3 运行 scripts/build_asn.py，依次传入 DB-IP ASN Lite CSV gzip 路径和已验证的 SHA256。生成 as4.bin、as6.bin、as-org.bin |
| 省市与网络 | 设置 COUNTING_DATA 为当前用户拥有的 0700 目录，使用 Python 3 分别运行 scripts/cities.py 和 scripts/networks.py。脚本会联网。可按需配置定时任务，建议每日检查城市索引，每小时检查网络列表。更新失败时检查退出码与索引时间 |
| 矢量地图 | 安装 Shapely 2，在空目录准备 natural-earth.json（带 ISO_A2_EH 的世界 GeoJSON）、100000.json（中国轮廓）、100000_full.json（省级边界）和可选的省级行政代码.json（市级边界）。依次用 Python 运行 scripts/map_base.py、scripts/map_world.py、scripts/map_atlas.py，将 world.json 和 atlas.json 成对安装 |

地图脚本生成简化示意图。公开展示前需核对边界、数据授权和适用的地图审核要求。IP 地址、网络分类及城市只表示估计结果，不应作为鉴权依据。
