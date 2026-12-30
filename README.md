# workbench-video

免费、不占本机磁盘的视频归档流水线：盯着 B 站 / YouTube 博主的新视频 → GitHub Actions 临时下载 → 上传到 Telegram 私密频道 workbench-video → 状态发布到 status 分支 → 工作台信息站「视频-下载」栏实时展示。B站博主当天是否发了动态也会写进 status 用于提醒（不下载动态内容）。

仓库公开（公开仓库不消耗私有仓库的免费 Actions 分钟数），只放代码、watchlist、state 和 status；视频只存在 Telegram，凭据存在 Actions Secrets。

## 工作方式

- 每 30 分钟跑一次 src/run.mjs
- B 站：WBI 签名列表接口 + 登录 cookie（BILI_COOKIE），yt-dlp 带 cookie 下载，最高 1080p
- B 站动态提醒（2026-12-29）：用同一 BILI_COOKIE + WBI 请求空间动态接口；只统计当天发布、不是投稿视频 / 直播 / 合集更新等的动态，写进 status 的每个博主 today.dynamics = { posted, latest }（latest 只留元数据，不下载正文和图片）。
- YouTube：**真实 Chromium 取流**（Playwright 打开 watch 页 → 拿到 playerResponse → 浏览器自己把媒体分片拉下来），2026-12-27 实测 runner 上 playability=OK、65 个格式、实际下载 3.6MB
- 超过约 1.9GB 的视频用 ffmpeg 无损分段，保证每段小于 Telegram 免费账号 2GB 单文件上限
- 用 gramjs 和账号 session 上传到私密频道；上传前扫描最近消息去重，支持分段续传
- 状态写到 status 分支（每次运行强制更新），工作台通过 /api/info/archive 读取

## 当前监控

| 博主 | 平台 | 主页 | 起始日期 |
| --- | --- | --- | --- |
| 树隐 | B站 UID 263155 | https://space.bilibili.com/263155/video | 2026-12-27 |

Telegram 频道：workbench-video（id 5964991906，私密频道）。

## 增加博主

编辑 watchlist.json，在 creators 里加一项：

    { "id": "bili:263155", "platform": "bilibili", "name": "树隐", "mid": "263155",
      "url": "https://space.bilibili.com/263155/video", "since": "2026-12-27" }

YouTube 用 platform: "youtube" + channelId（UC 开头）。since 用 YYYY-MM-DD（北京时间，含当天）；此日期之前的旧视频不会自动回补。已保存的会自动去重，失败最多重试 5 次。

## Actions Secrets

| 名称 | 说明 |
| --- | --- |
| TG_API_ID / TG_API_HASH | Telegram 账号凭据 |
| TG_SESSION | gramjs StringSession（等同账号登录态，泄露后请在 Telegram 设置里终止其他登录）。**必须是为 GitHub Actions 单独登录的 session，不要复用本机工作台正在用的 session；共用同一个 auth key 会触发 406 AUTH_KEY_DUPLICATED。** |
| BILI_COOKIE | B 站 Cookie 字符串（含 SESSDATA、bili_jct、DedeUserID）。没有它 GitHub 机房 IP 会被 B 站风控（-352/412） |
| YT_COOKIES_B64 | YouTube cookies.txt 的 base64（.youtube.com + .google.com + .google.com.hk 的完整登录态） |
| YT_PROXY | 可选。YouTube 取流的出口代理（http:// 或 socks5://）；出口 IP 被 YouTube 标记时需要换 |
| TG_CHANNEL | 可选，默认 5964991906 |

## YouTube 取流的坑（2026-12-27 实测）

yt-dlp 在 YouTube 上会只拿到 storyboard（缩略图），报 No player URL available / No video formats found。逐项排查后确认：

- 不是 cookie 问题：带完整登录 cookie 后不再报匿名提示
- 不是缺 PO token：bgutil-ytdlp-pot-provider 能生成 gvs token，但 yt-dlp 仍然拿不到流
- 不是 visitor data / 客户端问题：web、web_creator、web_embedded、mweb、tv、ios、android_vr、tv_simply 全试过
- 不是「假浏览器」问题：runner 上 Playwright + Chromium 打开 watch 页，标题正常渲染，但 player API 返回 LOGIN_REQUIRED

最终解法是**不用 yt-dlp，改用真实浏览器**：

1. Playwright 启动 Chromium，注入完整 cookie（77 条，含 .google.com.hk / .google.com.sg）
2. 打开 watch 页，页面自己拿到 playerResponse（playability=OK、65 个格式）
3. 监听 response 事件，把 googlevideo 的媒体分片直接落盘

要点：cookie 必须**全量**（只注入 18 条时 player API 会返回 LOGIN_REQUIRED），出口 IP 也不能是被标记的机房 IP。

## 状态

- 实时状态：https://api.github.com/repos/SakuraL25/workbench-video/contents/status.json?ref=status
- status 分支每次运行用单提交强制更新；main 只在归档状态变化时提交 state.json
- status.json 的 creators[].today.dynamics 是当天动态提醒（posted 计数 + latest 元数据）
- 工作台信息站通过本机 8150 的 /api/info/archive 读取（多来源并取最新，绕过 CloudFront 区域封锁与 CDN 缓存）

## 手动测试

Actions → workbench-video → Run workflow → force_video 填 BV 号或 YouTube 链接，可强制归档一条已有视频；已保存的会自动跳过。

## 已知限制

- GitHub Actions 定时任务可能延迟几分钟
- B 站列表、动态和下载都依赖登录 cookie；cookie 过期后会出现「检查失败」，需要重新扫码获取
- YouTube 依赖 Chromium + 完整 cookie；出口 IP 被标记时只能降级为「仅记录」
- Telegram 免费账号单文件 2GB，长视频会分段上传，每段是独立 mp4，标题标注第 x/y 段
- 仅作个人收藏，下载和二次上传请遵守平台条款与版权，不要公开传播
