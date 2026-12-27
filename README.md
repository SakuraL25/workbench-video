# workbench-video

免费、不占本机磁盘的视频归档流水线：盯着 B 站 / YouTube 博主的新视频 → GitHub Actions 临时下载 → 上传到 Telegram 私密频道 workbench-video → 状态发布到 status 分支 → 工作台信息站「视频-下载」栏实时展示。

仓库公开（公开仓库不消耗私有仓库的免费 Actions 分钟数），只放代码、watchlist、state 和 status；视频只存在 Telegram，凭据存在 Actions Secrets。

## 工作方式

- 每 30 分钟跑一次 src/run.mjs
- B 站：WBI 签名列表接口 + 登录 cookie（BILI_COOKIE），yt-dlp 带 cookie 下载，最高 1080p —— **已跑通**
- YouTube：频道 RSS 检测新视频（不需要 cookie）；**云端下载受限**，见下方说明；下载失败时会自动降级为「仅记录」（把标题+链接存进频道，不丢线索）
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
| TG_SESSION | gramjs StringSession（等同账号登录态，泄露后请在 Telegram 设置里终止其他登录） |
| BILI_COOKIE | B 站 Cookie 字符串（含 SESSDATA、bili_jct、DedeUserID）。没有它 GitHub 机房 IP 会被 B 站风控（-352/412） |
| YT_COOKIES_B64 | YouTube cookies.txt 的 base64（已配置） |
| YT_PROXY | 可选。YouTube 下载的出口代理（http:// 或 socks5://），需要**住宅 IP**；机房 IP 取不到流 |
| TG_CHANNEL | 可选，默认 5964991906 |

## YouTube 云端下载的实测结论（2026-12-27）

已逐项排除：

- 不是 cookie 问题：登录 cookie 完整（.youtube.com 的 SID / __Secure-3PSID / LOGIN_INFO / PREF 齐全），带 cookie 时不再报 "Sign in to confirm you're not a bot" 的匿名提示，但 player API 仍返回 LOGIN_REQUIRED
- 不是缺 PO token：Actions 里起了 bgutil-ytdlp-pot-provider（Docker 镜像），日志确认生成了 gvs PO Token
- 不是 visitor data 不匹配：把 cookie 里的 VISITOR_INFO1_LIVE 显式作为 visitor_data 传入，仍然无效
- 不是客户端问题：web / web_creator / web_embedded / mweb / tv / ios / android_vr / tv_simply 全部试过，只返回 storyboard
- 不是「假浏览器」问题：runner 上装 Playwright + Chromium + 注入 cookie，页面标题正常渲染，但 player API 同样 LOGIN_REQUIRED
- 不是本机 IP 问题：本机直连被墙（走代理），走代理同样失败
- 不是节点问题：Clash 里切过 14+ 节点（含香港原生 IP、��湾、日本、美国），出口 IP 全被 YouTube 标记

根因：YouTube 现在要求「**真实浏览器会话 + 住宅出口 IP**」这一组合才给音视频流；所有可用的出口（GitHub 机房 IP、机场的 AWS 出口）都在黑名单里。

可行做法：

1. 配 YT_PROXY 指向一个住宅 IP 的代理（免费方案有限，付费住宅代理较便宜）
2. 保持现状：YouTube 只做检测 + 「仅记录」存档（标题和链接进频道，文件需要手动下载）
3. 油管彻底交给第三方下载服务

B 站链路不受影响，已经完全跑通。

## 状态

- 实时状态：https://api.github.com/repos/SakuraL25/workbench-video/contents/status.json?ref=status
- status 分支每次运行用单提交强制更新；main 只在归档状态变化时提交 state.json
- 工作台信息站通过本机 8150 的 /api/info/archive 读取（多来源并取最新，绕过 CloudFront 区域封锁与 CDN 缓存）

## 手动测试

Actions → workbench-video → Run workflow → force_video 填 BV 号或视频链接，可强制归档一条已有视频；已保存的会自动跳过。

## 已知限制

- GitHub Actions 定时任务可能延迟几分钟
- B 站列表和下载都依赖登录 cookie；cookie 过期后会出现「检查失败」，需要重新扫码获取
- Telegram 免费账号单文件 2GB，长视频会分段上传，每段是独立 mp4，标题标注第 x/y 段
- 仅作个人收藏，下载和二次上传请遵守平台条款与版权，不要公开传播
