/* 站点配置：部署好 Cloudflare Worker 后，把下面的 api 改成 Worker 的地址（不要以 / 结尾），
   例如 "https://quant-kb-notion.你的子域.workers.dev"。留空时 Notion 与联网搜索会显示设置提示。 */
window.KB_CONFIG = {
  api: ""
};
