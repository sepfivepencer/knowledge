# 量化交易从零到一 · 可视化知识库

一个简体中文的量化交易入门知识库：八个学习站点组成一条路线，每站都有完整讲解、可以拖动参数的小实验、术语卡片、测验和延伸资源。

线上地址：<https://hpcis.me/knowledge/>（`sepfivepencer.github.io/knowledge/` 会自动跳转到这里）

## 有什么

- **八站学习路线**：认识市场 → Python 工具 → 获取数据 → 策略思想 → 回测验证 → 风控与绩效 → 实盘交易 → 机器学习进阶。学完一站，路线图上对应的站点会亮起，进度保存在浏览器里。
- **完整讲解**：每站包含概念、公式和算例，用自己的话写成；参考来源列在每站末尾。
- **交互小实验**：盘口吃单与滑点、滚动窗口、复权、三类策略、未来函数与过拟合、凯利仓位、订单状态机与风控、模型复杂度与滚动验证。图表使用随机生成的示例行情。
- **测验与术语卡**：每站 4 道题，答对 3 道自动点亮；正文里的术语悬停或点击即可看解释。
- **Notion 导入导出**：访客可以连接自己的 Notion，把页面导入成站内笔记，也可以把选中的知识库内容导出成 Notion 页面。
- **联网搜索**：输入关键词，结果以卡片形式出现，可以直接加入导出篮。
- **我的笔记与导出篮**：笔记存在浏览器本地；导出篮可以导出到 Notion，也可以复制或下载 Markdown。

内容仅供学习交流，不构成投资建议。

## 目录

```
site/                 静态站点，原样发布到 GitHub Pages（无需构建）
  index.html
  config.js           后端 Worker 地址，留空则 Notion 与搜索显示设置提示
  content/stages.json 八站全部内容
  assets/             样式、脚本与小实验
worker/               Cloudflare Worker：Notion OAuth、导入导出、网页搜索
.github/workflows/    推送到 main 后自动发布 site/ 到 GitHub Pages
```

## 本地预览

```bash
cd site
python3 -m http.server 8000
```

浏览器打开 <http://localhost:8000>。站点是纯静态文件，不需要安装依赖。

## 发布

仓库的 Pages 来源已设为 GitHub Actions。推送到 `main` 且改动了 `site/` 时，`.github/workflows/pages.yml` 会自动发布；也可以在 Actions 页面手动运行“发布到 GitHub Pages”。

## 开启 Notion 与联网搜索

这两项需要部署 `worker/` 里的 Cloudflare Worker（免费版即可），步骤见 [worker/README.md](worker/README.md)。部署后把 Worker 网址填进 `site/config.js` 的 `api`，推送即可生效。

## 修改内容

所有讲解都在 `site/content/stages.json`。每一站的字段：

| 字段 | 说明 |
| --- | --- |
| `id`、`n`、`title` | 站点标识、序号、标题 |
| `keywords`、`summary`、`goals` | 关键词、一句话概括、学习目标 |
| `sections` | 正文小节：`heading`、`body`（段落数组）、`bullets`、`formula`、`example` |
| `terms` | 术语卡：`term`、`def` |
| `pitfalls` | 常见误区 |
| `quiz` | 测验：`q`、`options`（4 个）、`answer`（正确选项序号，从 0 开始）、`explain` |
| `code` | 示例代码：`title`、`lang`、`src` |
| `resources` | 延伸资源：`name`、`url`、`lang`、`type`、`free`、`note` |
| `sources` | 本站讲解参考的来源：`name`、`url` |
