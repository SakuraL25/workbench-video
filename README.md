# workbench-video

免费、不占本机磁盘的视频归档流水线：盯着 B 站 / YouTube 博主的更新，发现新视频 → GitHub Actions 临时下载 → 上传到 Telegram 私密频道 workbench-video → 更新状态。仓库公开，只放代码、watchlist、state 和 status；视频在 Telegram，凭据放在 Actions Secrets。

## 工作方式

- 每 30 分钟由 GitHub Actions 跑一次 src/run.mjs；公开仓库不消耗私有仓库的免费分钟数
- B 站：WBI 列表接口（匿名可用；被 412 时自动回退 yt-dlp），优先下载 1080p H.264/AAC
- YouTube：频道 RSS 检测更新；下载需要 YT_COOKIES_B64，否则会记录失败
- 下载后超过约 1.9GB 时，用 ffmpeg 无损分段，保证每段小于 Telegram 免费账号的 2GB 单文件限制
- 用 gramjs 和你的 Telegram 账号 session 上传到私密频道；上传前扫描最近消息去重，支持分段续传
- 状态写到 status 分支；工作台信息站的「视频-下载」区域读取并显示今日是否发视频、是否已保存

## 当前监控

- 树隐（B 站 UID 263155）：https://space.bilibili.com/263155/video
- 起始日期：2026-12-27（此前旧视频不自动回补）
- Telegram 频道：workbench-video（id 5964991906，私密）

## 增加博主

编辑 watchlist.json，在 creators 数组里加一项。B 站需要 mid，YouTube 需要 channelId；since 用 YYYY-MM-DD（北京时间，含当天）。已保存记录会自动去重；失败最多重试 5 次。

## Actions Secrets

仓库 Settings → Secrets and variables → Actions：

- TG_API_ID：Telegram api_id
- TG_API_HASH：Telegram api_hash
- TG_SESSION：gramjs StringSession（当前存在本机 _data/tg.session）
- BILI_COOKIE：可选，B 站 Cookie 字符串；1080p 匿名通常可用，遇到 412 或需要高码率时配置
- YT_COOKIES_B64：可选，YouTube cookies.txt 的 base64；下载 YouTube 视频需要
- TG_CHANNEL：可选，默认 5964991906

凭据不要提交进 git。session 等同于 Telegram 账号登录态，泄露后请在 Telegram 设置里终止其他登录。

## 状态

- 实时状态分支：https://raw.githubusercontent.com/SakuraL25/workbench-video/status/status.json
- status 分支每次运行用单提交强制更新，main 只在有归档变化时提交 state.json
- 工作台信息站通过本机 8150 的 /api/info/archive 读取

## 手动测试

Actions → workbench-video → Run workflow → force_video 填 BV 号或视频链接，可强制归档一条已有视频；已保存的会自动跳过。

## 限制

- GitHub Actions 定时任务可能延迟几分钟
- Telegram 免费账号单文件 2GB，长视频会分段上传，每段是独立 mp4，标题会标第 x/y 段
- YouTube 下载需要 cookies；B 站登录专属或高码率内容需要有效的 BILI_COOKIE
- 仅作个人收藏，下载和二次上传请遵守平台条款与版权，不要公开传播
