# 部署手册

花生支持四种部署姿势，任选其一，全部**0 元托管**（Cloudflare 免费额度）。

## 前置要求

- [Cloudflare 免费账号](https://dash.cloudflare.com/sign-up)
- Node.js 18+（本地命令行部署需要）

## 方式一：本地一键部署（推荐）

```bash
npm install          # 安装 API 依赖
npx wrangler login   # 浏览器授权登录一次（弹页点击 Allow）
node deploy.mjs      # 一键完成剩余全部
```

`deploy.mjs` 分为 9 个阶段，**幂等可重跑**（已存在的资源自动跳过）：

| 步骤 | 内容 | 说明 |
|---|---|---|
| 1/9 | 依赖检查 | 缺 `node_modules` 自动安装 API 依赖 |
| 2/9 | 登录检查 | `wrangler whoami`，未登录给出引导 |
| 3/9 | D1 数据库 | 已存在则复用，不存在则创建 |
| 4/9 | 回写配置 | 将 Worker、数据库名称及 ID 写入 `wrangler.toml`；未设置环境变量时沿用文件中的名称 |
| 5/9 | Schema 与迁移 | 导入 `schema.sql`、V2/V3 表和 `migrations/001-007` |
| 6/9 | 种子数据 | 已有用户则跳过，保护注册账号与管理员 |
| 7/9 | 前端构建 | Vue3 → `dist/`；`--api-only` 可跳过 |
| 8/9 | 发布与自检 | 部署 Worker 并请求 `/api/health` |
| 9/9 | Secret 检查 | 未设置时生成 `JWT_SECRET`；已有密钥绝不覆盖 |

**Windows 用户提示**：中文路径下会自动切换到英文目录构建再拷回，无需手动处理；
网络抖动自动重试 3 次。

只改了 API 不动前端时可用快速通道：

```bash
npm run deploy        # 等价 wrangler deploy（跳过重新构建）
```

## 方式二：GitHub Actions 自动部署

1. Fork / 推送本仓库到你的 GitHub。
2. 创建 API Token：<https://dash.cloudflare.com/profile/api-tokens>
   （选 "Edit Cloudflare Workers" 模板，或自定义最小权限：
   Workers Scripts:Edit + D1:Edit + Account:Read）。
3. 仓库 Settings → Secrets and variables → Actions 添加：

   | Secret | 值 |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | 上一步创建的 Token |
   | `CLOUDFLARE_ACCOUNT_ID` | dash 右侧栏 Account ID |

4. 在 Actions 页手动触发 "Deploy to Cloudflare Workers"（workflow_dispatch），
   自动执行 `node deploy.mjs` 完成部署。

## 方式三：Cloudflare Git 集成（Workers Builds）

不要直接使用默认的 `npx wrangler deploy` 发布新建的 D1 数据库：它不会创建数据表或注入 `JWT_SECRET`，验证码、登录和注册会因此返回服务器错误。请用部署脚本完成数据库迁移和 Secret 初始化：

1. Cloudflare Dashboard → Workers & Pages → 创建 Worker → 连接 GitHub 仓库。
2. Deploy command 设为 `node deploy.mjs`；构建命令留空；根目录 `/`。
   配置 Cloudflare API Token（Account Settings:Read、Workers Scripts:Edit、D1:Edit）。
3. 默认读取仓库 `wrangler.toml` 中的 Worker 与 D1 名称；如需覆盖，再设置 `WORKER_NAME` 和 `DB_NAME` 构建变量。
   部署脚本会导入数据库表与迁移、构建前端、部署 Worker，并在缺少时生成 `JWT_SECRET`。
4. 每次推送到 `main` 自动部署；前端 `dist/` 也随仓库更新。

> **同账号部署多个实例**：为每个实例配置独立的 `WORKER_NAME` 和 `DB_NAME`；脚本会从 D1 列表按名称复用或创建数据库，并回写对应数据库 ID。确认 Worker Builds 的 API Token 有上述权限。

## 方式四：API Token 纯命令行（服务器 / CI 无浏览器）

```bash
set CLOUDFLARE_API_TOKEN=你的token      # macOS/Linux: export CLOUDFLARE_API_TOKEN=...
node deploy.mjs
```

## 部署后验证

```bash
curl https://<你的worker名>.workers.dev/api/health
curl "https://<你的worker名>.workers.dev/api/posts?page=1&limit=20"
```

浏览器打开根路径即博客首页（瀑布流 + 分类 / 标签 / 搜索 / 详情 / 评论）。

> **大陆访问提示**：`*.workers.dev` 在中国大陆访问不畅。正式使用请绑定自有域名：
> Cloudflare 控制台 → 你的域名接入（免费）→ Workers 路由 / 自定义域，
> 绑定后全球（含国内）可达。

## 日常运维

```bash
npm run gen:seed              # 重新生成一批种子数据
npm run db:seed:remote        # 覆盖导入线上数据库
npm run db:export             # 导出 backup.sql 备份留档
npx wrangler tail             # 实时查看线上日志
npx wrangler rollback         # 回滚到上一版本
npx wrangler deployments list # 查看部署历史
```

## 本地开发

```bash
npm run dev                   # wrangler dev @8787（本地 D1 + API + 前端资产）
cd frontend && npm run dev    # 仅前端 @5173（vite 代理 /api → 8787）
```

首次 `wrangler dev` 会创建本地 D1；按需执行 `npm run db:schema:local`、`npm run db:seed:local` 初始化结构和示例数据。开发认证接口时还需在本地设置 `JWT_SECRET`（例如放入不提交的 `.dev.vars`）。

图片、视频上传使用 Cloudflare ImgBed。`wrangler.toml` 中的 `IMG_UPLOAD_FOLDER` 默认是 `a`，新文件会保存在图床 `/file/a/` 目录；已有上传文件不会移动。

`schema.sql` 包含基础内容表与站点公告配置。部署脚本会继续执行版本迁移，包括个人兴趣标签迁移 `007-profile-interests.sql`；不要仅对已有数据库重复导入初始数据。

## 常见问题

| 问题 | 处理 |
|---|---|
| 重新部署会覆盖数据吗？ | 不会：`deploy.mjs` 检测到已有用户自动跳过种子导入（保护注册账号与管理员）；建表/迁移全部幂等 |
| 想换一批内容？ | `npm run gen:seed` 重新生成 `seed.sql` 后重跑 `node deploy.mjs` |
| 前端改了代码怎么发布？ | 重跑 `node deploy.mjs`（自动重新构建 dist 并部署） |
| D1 导入报事务错误？ | D1 不支持 `BEGIN TRANSACTION` / `PRAGMA`，`wrangler d1 execute --file` 本身原子，无需包裹 |
| 部署成功但访问超时？ | 大陆网络对 workers.dev 的干扰；绑定自有域名或用海外网络验证 |

> AI生成
