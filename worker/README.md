# Notion 连接与网页搜索 Worker

这是知识库的小后端，跑在 Cloudflare Workers 免费版上，没有 npm 依赖。它做三件事：

- **Notion 登录（OAuth）**：访客授权后，Worker 在服务器端保管 Notion 令牌，浏览器只拿到一个随机会话号，看不到令牌。
- **导入 / 导出**：读取访客授权的 Notion 页面，转成站点能显示的笔记；把访客在“导出篮”里选好的内容写成一个新的 Notion 页面。
- **网页搜索**：替站点调用搜索 API（默认 Tavily），把结果整理成卡片数据。API Key 只存在 Worker 里。

没部署 Worker 时，站点照样能用：讲解、小实验、测验、进度、本地笔记、复制或下载 Markdown 都不依赖后端；只有 Notion 和联网搜索会显示“尚未配置”。

## 接口一览

| 方法与路径 | 说明 |
| --- | --- |
| `GET /health` | 健康检查，返回 `{ok, notion, search}`，后两项表示是否已配置 |
| `GET /auth/login?return=<站点网址>` | 跳转到 Notion 授权页 |
| `GET /auth/callback` | Notion 授权回调，跳回站点并在 `#notion_session=` 带上会话号 |
| `GET /api/me` | 当前连接的工作区 |
| `GET /api/pages?query=&cursor=` | 列出访客授权给本连接的页面 |
| `GET /api/pages/<id>` | 读取一个页面的内容（最多 3 层、800 个块） |
| `POST /api/export` | 在指定父页面下新建页面并写入内容（最多 1000 个块） |
| `POST /api/logout` | 删除会话 |
| `GET /api/search?q=&n=&lang=` | 网页搜索，每个 IP 每 10 分钟最多 30 次 |

`/api/me`、`/api/pages`、`/api/export`、`/api/logout` 需要请求头 `Authorization: Bearer <会话号>`。

## 部署步骤（约 15 分钟）

需要：一个 Cloudflare 免费账号、一个 Notion 账号、Node.js 22 或更新版本。

### 1. 登录 Cloudflare 并创建 KV

```bash
cd worker
npx wrangler login
npx wrangler kv namespace create SESSIONS
```

把输出里的 `id` 粘贴到 `wrangler.toml`，替换 `REPLACE_WITH_YOUR_KV_NAMESPACE_ID`。

### 2. 先部署一次，拿到 Worker 网址

```bash
npx wrangler deploy
```

第一次部署时如果提示注册 `workers.dev` 子域，按提示选一个名字。部署完成后会得到类似
`https://quant-kb-notion.<你的子域>.workers.dev` 的网址，下面称为 **Worker 网址**。

### 3. 在 Notion 创建公共连接（OAuth）

1. 打开 Notion 开发者后台：<https://app.notion.com/developers/connections>
2. 在 **Developer connections** 里点 **New connection**，填一个名字（例如“量化知识库”）。
3. **Authentication method** 选 **OAuth**。
4. **Redirect URIs** 填：`<Worker 网址>/auth/callback`
5. **Installable in** 选 **Any workspace**，这样任何访客都能连接自己的 Notion。然后点 **Create connection**。
6. 在 **Configuration** 页：
   - 能力（Capabilities）勾选 **Read content** 和 **Insert content**。
   - 用户信息选 **No user information** 即可，Worker 不需要访客的邮箱。
   - 复制 **OAuth client ID** 和 **OAuth client secret**。

注意：创建时所在的工作区会成为这个连接的开发工作区，之后不能改；“Installable in”创建后也不能改。如果后台要求填写网站、隐私政策等信息，填知识库的网址即可。

### 4. 申请搜索 API Key

推荐 **Tavily**：在 <https://app.tavily.com> 注册即可拿到 Key（以 `tvly-` 开头）。免费版每月 1,000 个额度，不用绑卡，每月 1 日重置；本站每次搜索用 basic 模式，只扣 1 个额度。

也可以用 **Brave Search API**，但它已在 2026 年 2 月取消免费档，注册要绑信用卡；付费计划每月送 5 美元额度（约 1,000 次搜索），前提是在网站上注明使用了 Brave 搜索，超出部分会按量扣费。改用 Brave 时，把 `wrangler.toml` 里的 `SEARCH_PROVIDER` 改成 `"brave"`。

### 5. 写入机密

机密不要写进任何文件，用下面的命令逐个粘贴：

```bash
npx wrangler secret put NOTION_CLIENT_ID
npx wrangler secret put NOTION_CLIENT_SECRET
npx wrangler secret put SEARCH_API_KEY
```

### 6. 检查允许的来源，再部署一次

`wrangler.toml` 里的 `ALLOWED_ORIGINS` 已经包含站点现在的地址 `https://hpcis.me`（`sepfivepencer.github.io/knowledge/` 会自动跳转到这里）。如果站点换了域名，把新域名（只写协议和域名，不带路径）加进去，多个用英文逗号分隔。

列表里的网站只登记了 https 地址，所以请在自定义域名所在的用户站点仓库里，打开 Pages 设置勾上 **Enforce HTTPS**。否则用 http 打开网站的访客连不上 Notion，也用不了搜索。

改好后再部署一次：

```bash
npx wrangler deploy
```

浏览器打开 `<Worker 网址>/health`，看到 `{"ok":true,"notion":true,"search":true}` 就说明配置齐了。

### 7. 让站点用上 Worker

编辑仓库里的 `site/config.js`：

```js
window.KB_CONFIG = { api: "https://quant-kb-notion.<你的子域>.workers.dev" };
```

网址末尾不要加 `/`。提交并推送到 `main` 后，GitHub Pages 会自动重新发布。

## 本地调试

```bash
npm test            # 运行全部单元测试（Node 自带测试框架，不需要安装依赖）
npx wrangler dev    # 在 http://localhost:8787 运行 Worker
```

另开一个终端，在 `site/` 目录运行 `python3 -m http.server 8000`，把 `site/config.js` 的 `api` 临时改成 `http://localhost:8787`。要在本地走完 Notion 登录，需要在 Notion 连接里再加一个回调地址 `http://localhost:8787/auth/callback`，并用 `npx wrangler secret put` 之外的 `.dev.vars` 文件提供本地机密（这个文件不要提交）。

## 限额与安全

- **Workers 免费版**：每天 10 万次请求；每次请求最多 50 个子请求，所以 `NOTION_CALL_BUDGET` 设为 40。页面特别大时导入会截断，并在站点上提示。
- **KV 免费版**：每天 1,000 次写入（UTC 零点重置）。每次搜索写 1 次限流计数，每次登录写 2 次。个人站点一般够用，Tavily 的每月 1,000 次免费搜索通常会先用完。
- **会话**：保存在 KV 里，30 天后过期；访客点“断开”会立即删除。访客也可以随时在 Notion 的“设置 → 连接”里撤销授权。
- **来源校验**：只有 `ALLOWED_ORIGINS` 里的网站能调用接口，登录后也只会跳回这些网站。OAuth 的 `state` 有效期 10 分钟，一次性使用。
- **Notion API 版本**：默认使用 `2026-12-01`。需要时可以用环境变量 `NOTION_VERSION` 覆盖。
- **搜索结果缓存**：给 Worker 绑定自定义域名后，相同的搜索词会缓存 1 小时，更省额度（`workers.dev` 网址上缓存可能不生效）。
