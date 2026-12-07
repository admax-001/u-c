# API 文档（当前版本）

Base URL：`https://<你的worker名>.workers.dev`

统一响应格式：

```json
{ "code": 200, "message": "success", "data": { ... } }
```

错误响应：`{ "code": 4xx/5xx, "message": "错误描述" }`，HTTP 状态码同步返回。

分页参数（`page` 默认 1，`limit` 默认 20、上限 50）：

```json
{ "page": 1, "limit": 20, "total": 200, "pages": 10 }
```

---

## 公开读取接口

### 健康检查

```
GET /api/health
```

```json
{ "code": 200, "data": { "status": "ok", "version": "1.0.0", "time": "2026-11-23T02:00:00.000Z" } }
```

### 分类列表

```
GET /api/categories
```

首页频道 Tab 数据源；前端用 `category_title` 作为路由路径。

```json
{ "code": 200, "data": [ { "id": 1, "name": "学习", "title": "study", "category_title": "study" }, ... ] }
```

### 笔记分页（瀑布流）

```
GET /api/posts?page=1&limit=20&category=学习
```

- `category` 可传分类**名称**（`学习`）、**id**（`1`）或 `category_title`（`study`）
- 特殊频道值 `recommend`（推荐）/ `general`（通用）**不按分类过滤**，返回全量流
- 仅返回 `status = 0`（正常）的笔记

```json
{
  "code": 200,
  "data": {
    "posts": [ { "id": 1, "title": "...", "content": "...",
      "images": ["https://.../a.jpg"], "cover_image": "https://.../a.jpg",
      "image_count": 3, "category": "学习", "location": "",
      "view_count": 12, "like_count": 5, "comment_count": 2, "collect_count": 0,
      "liked": false, "collected": false, "verified": 0, "type": 1, "status": 0,
      "created_at": "2026-11-20 10:00:00",
      "user_id": "user001", "author_auto_id": 1, "author_account": "user001",
      "nickname": "昵称", "user_avatar": "https://.../avatar.jpg",
      "tags": [], "tags_detail": [] } ],
    "pagination": { "page": 1, "limit": 20, "total": 200, "pages": 10 }
  }
}
```

字段名与原 Vue3 前端 `transformPostData` 期望完全对齐，前端 api 层零改动对接。

### 笔记详情

```
GET /api/posts/:id?skipViewCount=false
```

- 返回单篇笔记（结构同上，另含 `tags` / `tags_detail` 标签聚合）
- 默认**浏览计数自增**；传 `skipViewCount=true` 跳过（如管理预览）
- 不存在或已删除返回 `404`

### 笔记评论

```
GET /api/posts/:id/comments?page=1&limit=10
```

按时间倒序；`limit` 默认 10。每条评论含嵌套 `user` 对象与 `replies: []`（V1 一级评论）。

```json
{
  "code": 200,
  "data": {
    "comments": [ { "id": 1, "post_id": 1, "parent_id": null,
      "content": "...", "created_at": "...", "like_count": 0, "liked": false,
      "user_id": "user001", "nickname": "...", "user_avatar": "...",
      "user": { "id": 1, "user_id": "user001", "nickname": "...", "avatar": "..." },
      "replies": [] } ],
    "pagination": { "page": 1, "limit": 10, "total": 8, "pages": 1 }
  }
}
```

### 标签

```
GET /api/tags            # 全量标签（按 use_count 降序）
GET /api/tags/hot?limit=20   # 热门标签（limit 上限 50）
```

```json
{ "code": 200, "data": [ { "id": 1, "name": "学习打卡", "use_count": 32 }, ... ] }
```

### 搜索

```
GET /api/search?type=posts&keyword=复习&tag=&page=1&limit=20
GET /api/search/posts?keyword=复习      # 同一处理器
```

- `keyword` 与 `tag` 至少传一个（否则 400）
- 标题 / 正文 LIKE 模糊匹配，标签经 `post_tags` 关联
- **响应结构与 `type` 相关**（对齐原版）：
  - `type=all`（默认）：`data` 为扁平帖子数组 + `tagStats`
  - `type=posts` / `videos`：包一层 `posts: { data, tagStats, pagination }`
- 搜索页直接渲染后端原始数据（不过 `transformPostData`），
  帖子对象为**扁平结构**：`author` 是字符串昵称而非嵌套对象
- `users` / `tags` 分区 V1 返回空结构（占位防前端报错）

```json
{
  "code": 200,
  "data": {
    "keyword": "复习", "tag": "", "type": "posts",
    "posts": { "data": [ { "id": 3, "title": "...", "author": "昵称", "avatar": "...", ... } ],
               "tagStats": [], "pagination": { "page": 1, "limit": 20, "total": 2, "pages": 1 } },
    "users": { "data": [], "pagination": { "page": 1, "limit": 20, "total": 0, "pages": 0 } },
    "tags":  { "data": [], "pagination": { "page": 1, "limit": 20, "total": 0, "pages": 0 } }
  }
}
```

### 搜索联想

```
GET /api/search/suggest?keyword=学
```

返回标签联想（按热度取 5 条）；`posts` / `users` V1 为空数组。

```json
{ "code": 200, "data": { "tags": [ { "id": "学习打卡", "name": "学习打卡" } ], "posts": [], "users": [] } }
```

### 关注流

```
GET /api/posts/following?page=1
```

需要登录；返回已关注用户发布的笔记。

### 用户主页笔记

```
GET /api/users/:userId/posts?page=1
```

默认只返回已发布笔记；本人可以使用 `status=all` 查询自己的草稿及审核状态。

### 用户资料与个性标签

```
GET /api/users/:userId
GET /api/users/:userId/personality-tags
PUT /api/users/:userId
```

资料更新要求登录且只能修改本人。支持昵称、头像、简介、性别、星座、MBTI、学历、专业及最多 5 个兴趣标签。

### 根路径状态页

```
GET /
```

仅 API 直连时可见（部署后前端资产优先接管 `/`）；返回服务名、版本与端点清单。

---

## 认证与写入接口

写入接口要求携带登录 JWT；涉及内容修改的接口还要求账号可写。管理员接口统一位于 `/api/admin/*`，要求管理员 JWT，并由后端再次验证管理员身份。

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/auth/captcha` | 获取注册验证码 |
| POST | `/api/auth/register`、`/api/auth/login` | 注册、登录 |
| GET | `/api/auth/me` | 获取当前账号资料 |
| PUT | `/api/users/:userId` | 更新本人资料 |
| POST / PUT / DELETE | `/api/posts`、`/api/posts/:id` | 发布、编辑、删除笔记 |
| POST / DELETE | `/api/likes`、`/api/posts/:id/collect` | 点赞、收藏 |
| POST / DELETE | `/api/users/:id/follow` | 关注 / 取消关注 |
| POST | `/api/comments` | 发表评论 |
| GET | `/api/notifications` | 查询通知 |
| POST / PUT | `/api/upload/image`、`/api/upload/video` | 上传图片或视频；默认存入图床 `/file/a/` |

## 站点公告

公开读取当前启用的公告；管理员可通过后台公告管理页编辑内容和启用状态。

```
GET /api/system/announcement
GET /api/admin/site-announcement
PUT /api/admin/site-announcement
```

`GET /api/system/announcement` 无公告时返回 `data: null`。管理接口要求管理员 JWT。
更新请求体示例：

```json
{ "content": "小站运行中，欢迎参观 可以加友链", "is_active": true }
```

公告最多 300 个字符；启用时内容不能为空。
