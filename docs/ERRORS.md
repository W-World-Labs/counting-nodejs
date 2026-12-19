# Counting 脱敏错误样本

打开私密项目报告 /r/项目名，输入密码，在错误遥测中生成只写令牌。前端令牌对站点使用者可见，不能用作身份凭据。写入接口 POST /error 允许跨域，不接受报告密码作为写入授权。请求为 application/json，正文上限 4096 字节。可以附上 message 和 stack 字符串。字段只用于排查问题，不参与分组。

```js
import { observeErrors } from './counting-errors.mjs'
const stop = observeErrors({
  origin: 'https://counting.example.org', // 替换为统计站点，默认使用当前网页的源
  project: 'my-project',
  token: '替换为项目写入令牌',
  component: 'checkout',
  release: '2.1.0'
})
// 卸载时调用 stop()
```

使用自定义上报时也要在发送前避免敏感信息。示例请求体如下。

```json
{
  "project": "my-project",
  "token": "替换为项目写入令牌",
  "type": "TypeError",
  "code": "LOAD_FAILED",
  "component": "checkout",
  "release": "2.1.0",
  "line": 42,
  "message": "Checkout failed",
  "stack": "at checkout (app.js:42:7)\nat render (main.js:12:3)"
}
```

浏览器模块先过滤，服务端独立再次过滤。消息仅保留有长度限制的首行，替换邮箱、IP、常见凭据、长标识、链接和疑似参数值。最多提取 10 帧，保留可识别函数、文件名和行列号，忽略路径、查询参数、源码与无法解析的帧。支持常见浏览器、Node.js 和部分 Python 格式。自动过滤可能漏掉非典型姓名、业务字段或短凭据，也可能误删排查信息。请勿传入请求体、用户资料、真实令牌或完整日志。访问日志仍按原有策略记录请求元数据。数据库内的脱敏样本不等同于加密存储。

每组最后一份有内容的样本单独保留 7 天，仅计数的请求不刷新样本有效期。停用写入不删除现有样本。样本在正常请求列表、报告 HTML、实时心跳和性能数据之外，仅使用同源表单 POST /r/项目名，action=sample 和 group=完整分组键按需读取。Redis 在读取时检查该项目的密码会话，未授权返回 403，无可用样本返回 404。切换标签页、关闭或 60 秒后清空显示。项目授权会话为 30 分钟，锁定后立即失效。
