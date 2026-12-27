# workbench-video

免费、不占本机磁盘的视频归档流水线：盯着 B 站 / YouTube 博主的新视频 → GitHub Actions 临时下载 → 上传到 Telegram 私密频道 workbench-video → 状态发布到 status 分支 → 工作台信息站「视频-下载」栏实时展示。

仓库公开（公开仓库不消耗私有仓库的免费 Actions 分钟数），只放代码、watchlist、state 和 status；视频只存在 Telegram，凭据存在 Actions Secrets。

## 工作方式

- 每 30 分钟跑一次 src/run.mjs；B 站和 YouTube 的「有没有发新视频」由列表接口 / RSS 判断
- B 站：WBI 签名列表接口 + 登录 cookie（BILI_COOKIE），yt-dlp 带 cookie 下载，最高 1080p
- YouTube：频道 RSS 检测更新；下载需要 YT_COOKIES_B64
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
| YT_COOKIES_B64 | 可选，YouTube cookies.txt 的 base64；下载 YouTube 视频需要 |
| TG_CHANNEL | 可选，默认 5964991906 |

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
