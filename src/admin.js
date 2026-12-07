// 黑小帅 V3 管理侧 —— /api/admin/*（Hono 子应用，挂载于 src/index.js）
// 鉴权：管理员中间件完整独立（解析 token → 会话 → 封禁 → is_admin 四层校验）
// 契约：对齐前端 CrudTable（{data, pagination} 响应 / RESTful CRUD / 批量删除 / 搜索排序分页）
import { Hono } from 'hono'
import { verify } from 'hono/jwt'
import { hashPassword } from './auth.js'

const admin = new Hono()

// 统一成功响应体（同 index.js 契约：{code:200, message, data}）
const ok = (data, message = 'success') => ({ code: 200, message, data })
// 统一失败响应体（业务码 + HTTP 状态码）
const fail = (code, message, status) => {
  const body = { code, message }
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
// 安全取整数（id/分页解析，非数字返回默认值）
const num = (v, dflt) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : dflt }

// 从 Cookie 头取值（管理端前端用 Cookie 会话，与用户端 request.js 一致）
function readCookie(c, name) {
  const raw = c.req.header('Cookie') || ''
  for (const part of raw.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return null
}

// ---------- 管理员鉴权中间件（全部 /api/admin 路由强制，完整四层校验）----------
admin.use('*', async (c, next) => {
  // ① 取 token（Bearer 或 Cookie，前端 admin store 用 Bearer）
  let token = null
  const auth = c.req.header('Authorization')
  if (auth && auth.startsWith('Bearer ')) token = auth.slice(7)
  if (!token) token = readCookie(c, 'hxs_token')
  if (!token) return fail(401, '未登录', 401)

  // ② JWT 验签
  let payload
  try {
    payload = await verify(token, c.env.JWT_SECRET, 'HS256')
  } catch {
    return fail(401, '登录已过期，请重新登录', 401)
  }

  // ③ 会话吊销检查
  const sess = await c.env.DB.prepare('SELECT is_active FROM user_sessions WHERE token_id = ?').bind(payload.jti).first()
  if (!sess || !sess.is_active) return fail(401, '登录已失效，请重新登录', 401)

  // ④ 封禁检查 + 管理员身份（唯一管理员 = is_admin = 1）
  const row = await c.env.DB.prepare('SELECT is_admin, is_active FROM users WHERE id = ?').bind(payload.uid).first()
  if (!row || !row.is_active) return fail(403, '该账号已被封禁', 403)
  if (!row.is_admin) return fail(403, '无管理员权限', 403)

  c.set('auth', { uid: payload.uid, jti: payload.jti })
  await next()
})

// ---------- 通用分页/排序参数 ----------
function pageOf(c, dfltLimit = 20) {
  const page = Math.max(1, num(c.req.query('page'), 1))
  const limit = Math.min(100, Math.max(1, num(c.req.query('limit'), dfltLimit)))
  return { page, limit, offset: (page - 1) * limit }
}
// 白名单排序（防注入：只允许声明的字段名）
function orderOf(c, allowed, dflt) {
  const f = c.req.query('sortField') || dflt
  const o = (c.req.query('sortOrder') === 'desc') ? 'DESC' : 'ASC'
  return allowed.includes(f) ? { sql: `ORDER BY ${f} ${o}`, field: f, dir: o } : { sql: `ORDER BY ${dflt} DESC`, field: dflt, dir: 'DESC' }
}

// ============================================================
// 站点公告（单条公告，公开读取，管理员编辑）
// ============================================================
admin.get('/site-announcement', async (c) => {
  const row = await c.env.DB.prepare(
    'SELECT content, is_active, updated_at FROM site_announcements WHERE id = 1'
  ).first()
  return c.json(ok(row ? {
    content: row.content,
    is_active: row.is_active === 1,
    updated_at: row.updated_at
  } : null))
})

admin.put('/site-announcement', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.content !== 'string') {
    return fail(400, '公告内容格式错误', 400)
  }
  if (![true, false, 0, 1].includes(body.is_active)) return fail(400, '公告状态格式错误', 400)

  const content = body.content.trim()
  if (content.length > 300) return fail(400, '公告内容不能超过 300 个字符', 400)
  const isActive = body.is_active === true || body.is_active === 1
  if (isActive && !content) return fail(400, '启用公告时内容不能为空', 400)

  await c.env.DB.prepare(
    `INSERT INTO site_announcements (id, content, is_active, updated_at, updated_by)
     VALUES (1, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?)
     ON CONFLICT(id) DO UPDATE SET
       content = excluded.content,
       is_active = excluded.is_active,
       updated_at = excluded.updated_at,
       updated_by = excluded.updated_by`
  ).bind(content, isActive ? 1 : 0, c.get('auth').uid).run()

  const row = await c.env.DB.prepare(
    'SELECT content, is_active, updated_at FROM site_announcements WHERE id = 1'
  ).first()
  return c.json(ok({
    content: row.content,
    is_active: row.is_active === 1,
    updated_at: row.updated_at
  }, '公告已保存'))
})

// ============================================================
// 动态监控（GET /admin/monitor/activities）
// 聚合最近的注册 / 发布笔记 / 发表评论，按时间倒序
// ============================================================
admin.get('/monitor/activities', async (c) => {
  const limit = Math.min(50, Math.max(1, num(c.req.query('limit'), 30)))
  const acts = []
  const u = await c.env.DB.prepare(
    'SELECT id, user_id, nickname, avatar, created_at FROM users ORDER BY created_at DESC, id DESC LIMIT ?'
  ).bind(limit).all()
  for (const r of (u.results || [])) acts.push({ id: `u${r.id}`, type: 'user_register', user_id: r.user_id, nickname: r.nickname, avatar: r.avatar, created_at: r.created_at, description: '注册了账号' })
  const p = await c.env.DB.prepare(
    'SELECT p.id, p.title, p.created_at, u.user_id, u.nickname, u.avatar FROM posts p LEFT JOIN users u ON p.user_id = u.id ORDER BY p.created_at DESC, p.id DESC LIMIT ?'
  ).bind(limit).all()
  for (const r of (p.results || [])) acts.push({ id: `p${r.id}`, type: 'post_publish', post_id: r.id, user_id: r.user_id, nickname: r.nickname, avatar: r.avatar, created_at: r.created_at, description: `发布了笔记《${r.title}》` })
  const cm = await c.env.DB.prepare(
    'SELECT cm.id, cm.post_id, cm.content, cm.created_at, u.user_id, u.nickname, u.avatar FROM comments cm LEFT JOIN users u ON cm.user_id = u.id ORDER BY cm.created_at DESC, cm.id DESC LIMIT ?'
  ).bind(limit).all()
  for (const r of (cm.results || [])) acts.push({ id: `c${r.id}`, type: 'comment_publish', post_id: r.post_id, target_id: r.post_id, comment_id: r.id, user_id: r.user_id, nickname: r.nickname, avatar: r.avatar, created_at: r.created_at, description: '发表了评论', content: (r.content || '').slice(0, 120) })
  acts.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
  return c.json(ok(acts.slice(0, limit)))
})

// ============================================================
// 用户管理（GET/POST/PUT/DELETE /admin/users）
// 列表含：计数、封禁状态展示；操作：封禁/解封、编辑、删除（级联）
// ============================================================
admin.get('/users', async (c) => {
  const { page, limit, offset } = pageOf(c)
  const kw = {
    user_id: (c.req.query('user_id') || '').trim(),
    nickname: (c.req.query('nickname') || '').trim(),
    email: (c.req.query('email') || '').trim()
  }
  const conds = []
  const params = []
  if (kw.user_id) { conds.push('u.user_id LIKE ?'); params.push(`%${kw.user_id}%`) }
  if (kw.nickname) { conds.push('u.nickname LIKE ?'); params.push(`%${kw.nickname}%`) }
  if (kw.email) { conds.push('u.email LIKE ?'); params.push(`%${kw.email}%`) }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : ''
  const ord = orderOf(c, ['id', 'fans_count', 'like_count', 'created_at'], 'id')
  // 排序字段需带表前缀映射
  const map = { id: 'u.id', fans_count: 'u.fans_count', like_count: 'u.like_count', created_at: 'u.created_at' }
  const orderSql = `ORDER BY ${map[ord.field] || 'u.id'} ${ord.dir}`

  const [cnt] = (await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM users u ${where}`
  ).bind(...params).all()).results
  const { results } = await c.env.DB.prepare(
    `    SELECT u.id, u.user_id, u.nickname, u.avatar, u.bio, u.email, u.location, u.gender, u.zodiac_sign, u.mbti, u.interests,
            u.education, u.major, u.follow_count, u.fans_count, u.like_count, u.is_active, u.is_admin, u.verified, u.created_at,
            (SELECT reason FROM user_ban ub WHERE ub.user_id = u.id AND ub.status = 0 ORDER BY ub.id DESC LIMIT 1) AS ban_reason
       FROM users u ${where} ${orderSql} LIMIT ? OFFSET ?`
  ).bind(...params, limit, offset).all()

  return c.json(ok({
    data: results.map(r => ({
      ...r,
      interests: JSON.parse(r.interests || '[]'),
      personality_tags: [r.gender, r.zodiac_sign, r.mbti].filter(Boolean),
      ban_status_display: r.ban_reason ? '封禁中' : '正常'
    })),
    pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) }
  }))
})

admin.get('/users/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const r = await c.env.DB.prepare(
    'SELECT id, user_id, nickname, avatar, bio, email, location, gender, zodiac_sign, mbti, education, major, interests, follow_count, fans_count, like_count, is_active, is_admin, verified, created_at FROM users WHERE id = ?'
  ).bind(id).first()
  if (!r) return fail(404, '用户不存在', 404)
  return c.json(ok({ ...r, interests: JSON.parse(r.interests || '[]') }))
})

admin.post('/users', async (c) => {
  const b = await c.req.json().catch(() => ({}))
  const userId = String(b.user_id || '').trim()
  const nickname = String(b.nickname || '').trim()
  const password = b.password
  if (!/^[A-Za-z0-9_]{3,15}$/.test(userId)) return fail(400, '黑小帅号需 3-15 位字母、数字或下划线', 400)
  if (!nickname || nickname.length > 30) return fail(400, '昵称需 1-30 个字符', 400)
  if (typeof password !== 'string' || password.length < 8 || password.length > 64 ||
    !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return fail(400, '密码需为 8-64 位且至少包含字母和数字', 400)
  }
  const dup = await c.env.DB.prepare('SELECT 1 FROM users WHERE user_id = ?').bind(String(b.user_id)).first()
  if (dup) return fail(409, '该黑小帅号已存在', 409)
  const interests = b.interests ?? []
  if (!Array.isArray(interests) || interests.length > 5 ||
    interests.some(item => typeof item !== 'string' || item.trim().length > 8)) {
    return fail(400, '兴趣标签最多 5 个，每个不超过 8 个字符', 400)
  }
  const email = String(b.email || '').trim()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, '邮箱格式不正确', 400)
  const passwordHash = await hashPassword(password)
  const r = await c.env.DB.prepare(
    `INSERT INTO users (user_id, nickname, password_hash, avatar, bio, email, location, gender, zodiac_sign, mbti, education, major, interests)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    userId, nickname, passwordHash, b.avatar || '', String(b.bio || '').slice(0, 200), email || null, b.location || '',
    b.gender || null, b.zodiac_sign || null, b.mbti || null, b.education || null, b.major || null,
    JSON.stringify([...new Set(interests.map(item => item.trim()).filter(Boolean))])
  ).run()
  return c.json(ok({ id: r.meta?.last_row_id }, '用户创建成功'), 201)
})

admin.put('/users/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const b = await c.req.json().catch(() => ({}))
  const row = await c.env.DB.prepare('SELECT id, is_admin FROM users WHERE id = ?').bind(id).first()
  if (!row) return fail(404, '用户不存在', 404)
  if (b.nickname !== undefined) {
    const nickname = String(b.nickname).trim()
    if (!nickname || nickname.length > 30) return fail(400, '昵称需为 1-30 个字符', 400)
    b.nickname = nickname
  }
  if (b.email !== undefined) {
    const email = String(b.email || '').trim()
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, '邮箱格式不正确', 400)
    b.email = email || null
  }
  if (b.is_active !== undefined && ![0, 1, '0', '1'].includes(b.is_active)) {
    return fail(400, '账号状态无效', 400)
  }
  if (b.verified !== undefined && ![0, 1, 2, '0', '1', '2'].includes(b.verified)) {
    return fail(400, '认证状态无效', 400)
  }
  if (row.is_admin && (b.is_active === 0 || b.is_active === '0')) return fail(400, '唯一管理员账号不可封禁/停用', 400)
  const fields = ['nickname', 'avatar', 'bio', 'email', 'location', 'gender', 'zodiac_sign', 'mbti', 'education', 'major', 'is_active', 'verified']
  const sets = []
  const params = []
  for (const f of fields) {
    if (b[f] !== undefined) { sets.push(`${f} = ?`); params.push(b[f]) }
  }
  if (b.interests !== undefined) {
    if (!Array.isArray(b.interests) || b.interests.length > 5 ||
      b.interests.some(item => typeof item !== 'string' || item.trim().length > 8)) {
      return fail(400, '兴趣标签最多 5 个，每个不超过 8 个字符', 400)
    }
    sets.push('interests = ?')
    params.push(JSON.stringify([...new Set(b.interests.map(item => item.trim()).filter(Boolean))]))
  }
  if (!sets.length) return fail(400, '无有效更新字段', 400)
  params.push(id)
  await c.env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...params).run()
  return c.json(ok({ id }, '用户已更新'))
})

admin.delete('/users/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const row = await c.env.DB.prepare('SELECT id, is_admin FROM users WHERE id = ?').bind(id).first()
  if (!row) return fail(404, '用户不存在', 404)
  if (row.is_admin) return fail(400, '唯一管理员账号不可删除', 400)
  // 级联清理（D1 无级联保证，显式逐表）
  for (const sql of [
    'DELETE FROM comments WHERE user_id = ?',
    'DELETE FROM likes WHERE user_id = ?',
    'DELETE FROM collections WHERE user_id = ?',
    'DELETE FROM follows WHERE follower_id = ? OR following_id = ?',
    'DELETE FROM notifications WHERE user_id = ? OR sender_id = ?',
    'DELETE FROM user_sessions WHERE user_id = ?',
    'DELETE FROM user_ban WHERE user_id = ?',
    'DELETE FROM post_images WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)',
    'DELETE FROM post_tags WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)',
    'DELETE FROM posts WHERE user_id = ?',
    'DELETE FROM users WHERE id = ?'
  ]) {
    const p = sql.includes('follower_id = ? OR following_id = ?') ? [id, id]
      : sql.includes('user_id = ? OR sender_id = ?') ? [id, id]
      : sql.includes('SELECT id FROM posts WHERE user_id = ?') ? [id]
      : [id]
    await c.env.DB.prepare(sql).bind(...p).run()
  }
  return c.json(ok({ id }, '用户已删除'))
})

admin.delete('/users', async (c) => {
  const { ids } = await c.req.json().catch(() => ({}))
  if (!Array.isArray(ids) || !ids.length) return fail(400, '缺少 ids', 400)
  const safeIds = ids.map(n => num(n, 0)).filter(n => n > 0)
  // 保护唯一管理员
  const adminRows = await c.env.DB.prepare(
    `SELECT id FROM users WHERE is_admin = 1 AND id IN (${safeIds.join(',')})`
  ).all()
  if (adminRows.results?.length) return fail(400, '包含管理员账号，不可批量删除', 400)
  let deleted = 0
  for (const id of safeIds) {
    const r = await c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run()
    if (r.meta?.changes) {
      await c.env.DB.prepare('DELETE FROM posts WHERE user_id = ?').bind(id).run()
      await c.env.DB.prepare('DELETE FROM comments WHERE user_id = ?').bind(id).run()
      deleted++
    }
  }
  return c.json(ok({ deleted }, `已删除 ${deleted} 个用户`))
})

// ---------- 封禁 / 解封（V3 核心管理动作）----------
admin.post('/users/:id/ban', async (c) => {
  const id = num(c.req.param('id'), 0)
  const b = await c.req.json().catch(() => ({}))
  const reason = String(b.reason || '').trim()
  const duration = String(b.duration || 'permanent')
  if (!reason) return fail(400, '请填写封禁原因', 400)
  const row = await c.env.DB.prepare('SELECT id, is_admin FROM users WHERE id = ?').bind(id).first()
  if (!row) return fail(404, '用户不存在', 404)
  if (row.is_admin) return fail(400, '唯一管理员账号不可封禁', 400)

  // 计算封禁结束时间；permanent → null（永久）
  const durMap = { '1h': 3600e3, '1d': 86400e3, '7d': 7 * 86400e3, '30d': 30 * 86400e3, '1y': 365 * 86400e3 }
  const endTime = duration === 'permanent' ? null : new Date(Date.now() + (durMap[duration] || 0)).toISOString()
  const status = duration === 'permanent' ? 3 : 0
  await c.env.DB.prepare(
    'INSERT INTO user_ban (user_id, reason, end_time, status, operator) VALUES (?, ?, ?, ?, ?)'
  ).bind(id, reason, endTime, status, c.get('auth').uid).run()
  await c.env.DB.prepare('UPDATE users SET is_active = 0 WHERE id = ?').bind(id).run()
  // 吊销该用户全部会话（封禁立即生效）
  await c.env.DB.prepare('UPDATE user_sessions SET is_active = 0 WHERE user_id = ?').bind(id).run()
  return c.json(ok(null, duration === 'permanent' ? '已永久封禁' : '已封禁'), 201)
})

admin.post('/users/:id/unban', async (c) => {
  const id = num(c.req.param('id'), 0)
  const row = await c.env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first()
  if (!row) return fail(404, '用户不存在', 404)
  await c.env.DB.prepare('UPDATE user_ban SET status = 1 WHERE user_id = ? AND status = 0').bind(id).run()
  await c.env.DB.prepare('UPDATE users SET is_active = 1 WHERE id = ?').bind(id).run()
  return c.json(ok(null, '已解封'))
})

// ============================================================
// 笔记管理（GET/PUT/DELETE /admin/posts + 详情 + 审核）
// ============================================================
admin.get('/posts', async (c) => {
  const { page, limit, offset } = pageOf(c)
  const kwUser = (c.req.query('user_display_id') || c.req.query('user_id') || '').trim()
  const kwTitle = (c.req.query('title') || '').trim()
  const statusQ = c.req.query('status')
  const typeQ = c.req.query('type')
  const categoryQ = c.req.query('category_id')
  const conds = ['1=1']
  const params = []
  if (kwUser) { conds.push('u.user_id LIKE ?'); params.push(`%${kwUser}%`) }
  if (kwTitle) { conds.push('p.title LIKE ?'); params.push(`%${kwTitle}%`) }
  if (statusQ !== undefined && statusQ !== '') { conds.push('p.status = ?'); params.push(num(statusQ, 0)) }
  if (typeQ !== undefined && typeQ !== '') {
    conds.push("CASE WHEN p.video_url IS NOT NULL AND p.video_url != '' THEN 2 ELSE 1 END = ?")
    params.push(num(typeQ, 0))
  }
  if (categoryQ !== undefined && categoryQ !== '') {
    if (categoryQ === 'null') conds.push('p.category_id IS NULL')
    else { conds.push('p.category_id = ?'); params.push(num(categoryQ, 0)) }
  }
  const where = 'WHERE ' + conds.join(' AND ')
  const ord = orderOf(c, ['id', 'view_count', 'like_count', 'comment_count', 'created_at'], 'id')
  const map = { id: 'p.id', view_count: 'p.view_count', like_count: 'p.like_count', comment_count: 'p.comment_count', created_at: 'p.created_at' }

  const [cnt] = (await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM posts p LEFT JOIN users u ON p.user_id = u.id ${where}`
  ).bind(...params).all()).results
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.title, p.content, p.status, p.view_count, p.like_count, p.collect_count, p.comment_count, p.created_at,
            p.category_id, p.location, p.video_url, p.cover_url,
            CASE WHEN p.video_url IS NOT NULL AND p.video_url != '' THEN 2 ELSE 1 END AS type,
            u.id AS author_id, u.user_id AS user_display_id, u.nickname AS author_name, u.avatar AS author_avatar,
            c.name AS category_name,
            (SELECT json_group_array(url) FROM (SELECT url FROM post_images WHERE post_id = p.id ORDER BY sort)) AS images_json,
            (SELECT json_group_array(name) FROM (
              SELECT t.name AS name FROM post_tags pt JOIN tags t ON pt.tag_id = t.id
              WHERE pt.post_id = p.id ORDER BY t.name
            )) AS tags_json
       FROM posts p LEFT JOIN users u ON p.user_id = u.id LEFT JOIN categories c ON p.category_id = c.id
       ${where} ORDER BY ${map[ord.field] || 'p.id'} ${ord.dir} LIMIT ? OFFSET ?`
  ).bind(...params, limit, offset).all()

  return c.json(ok({
    data: results.map(r => ({
      ...r,
      images: JSON.parse(r.images_json || '[]'),
      tags: JSON.parse(r.tags_json || '[]')
    })),
    pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) }
  }))
})

admin.get('/posts/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.title, p.content, p.status, p.view_count, p.like_count, p.collect_count, p.comment_count, p.location, p.created_at,
            p.video_url, p.cover_url,
            CASE WHEN p.video_url IS NOT NULL AND p.video_url != '' THEN 2 ELSE 1 END AS type,
            u.id AS author_id, u.user_id AS user_display_id, u.nickname AS author_name, u.avatar AS author_avatar,
            c.id AS category_id, c.name AS category_name,
            (SELECT json_group_array(pi.url) FROM post_images pi WHERE pi.post_id = p.id) AS images_json,
            (SELECT json_group_array(t.name) FROM post_tags pt JOIN tags t ON pt.tag_id = t.id WHERE pt.post_id = p.id) AS tags_json
       FROM posts p LEFT JOIN users u ON p.user_id = u.id LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.id = ?`
  ).bind(id).all()
  if (!results?.length) return fail(404, '笔记不存在', 404)
  const r = results[0]
  const images = JSON.parse(r.images_json || '[]')
  const tags = JSON.parse(r.tags_json || '[]')
  return c.json(ok({ ...r, images, tags, tags_detail: tags.map((name, i) => ({ id: i + 1, name })) }))
})

const normalizePostTags = (value) => {
  if (!Array.isArray(value)) return null
  const tags = [...new Set(value.map(tag => String(tag).trim()).filter(Boolean))]
  return tags.length <= 10 && tags.every(tag => tag.length <= 30) ? tags : null
}

const replacePostTags = async (env, postId, tags) => {
  const old = await env.DB.prepare(
    'SELECT t.id, t.name FROM post_tags pt JOIN tags t ON pt.tag_id = t.id WHERE pt.post_id = ?'
  ).bind(postId).all()
  const oldNames = new Set((old.results || []).map(row => row.name))
  const newNames = new Set(tags)

  for (const row of old.results || []) {
    if (!newNames.has(row.name)) {
      await env.DB.prepare('UPDATE tags SET use_count = MAX(0, use_count - 1) WHERE id = ?').bind(row.id).run()
    }
  }
  await env.DB.prepare('DELETE FROM post_tags WHERE post_id = ?').bind(postId).run()
  for (const tag of tags) {
    if (oldNames.has(tag)) {
      await env.DB.prepare('INSERT INTO post_tags (post_id, tag_id) SELECT ?, id FROM tags WHERE name = ?')
        .bind(postId, tag).run()
    } else {
      await env.DB.prepare(
        'INSERT INTO tags (name, use_count) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET use_count = use_count + 1'
      ).bind(tag).run()
      await env.DB.prepare('INSERT INTO post_tags (post_id, tag_id) SELECT ?, id FROM tags WHERE name = ?')
        .bind(postId, tag).run()
    }
  }
  await env.DB.prepare('DELETE FROM tags WHERE use_count <= 0').run()
}

admin.post('/posts', async (c) => {
  const b = await c.req.json().catch(() => ({}))
  const userId = num(b.user_id, 0)
  const title = String(b.title || '').trim()
  const content = String(b.content || '').trim()
  const status = num(b.status, 0)
  const type = num(b.type, 1)
  const viewCount = b.view_count === undefined ? 0 : Number(b.view_count)
  if (!userId || !await c.env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first()) {
    return fail(400, '作者不存在', 400)
  }
  if (!title || title.length > 100) return fail(400, '标题必填且不超过 100 个字符', 400)
  if (content.length > 5000 || (status === 0 && !content)) return fail(400, '已发布笔记需要正文且不超过 5000 字', 400)
  if (![0, 1, 2, 3].includes(status) || ![1, 2].includes(type)) return fail(400, '笔记状态或类型无效', 400)
  if (!Number.isSafeInteger(viewCount) || viewCount < 0) return fail(400, '浏览量必须是非负整数', 400)
  const categoryId = b.category_id == null || b.category_id === '' ? null : num(b.category_id, 0)
  if (categoryId && !await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?').bind(categoryId).first()) {
    return fail(400, '分类不存在', 400)
  }
  const tags = b.tags === undefined ? [] : normalizePostTags(b.tags)
  if (!tags) return fail(400, '标签最多 10 个，每个不超过 30 个字符', 400)
  const images = b.images === undefined ? [] : b.images
  if (!Array.isArray(images) || images.length > 18 || images.some(url => typeof url !== 'string' || !/^https?:\/\//.test(url))) {
    return fail(400, '图片链接无效或超过 18 张', 400)
  }
  const video = b.video && typeof b.video === 'object' ? b.video : null
  const videoUrl = type === 2 ? String(video?.url || b.video_url || '') : ''
  const coverUrl = type === 2 ? String(video?.coverUrl || b.cover_url || '') : ''
  if (type === 2 && status === 0 && !videoUrl) return fail(400, '已发布的视频笔记需要视频文件', 400)
  if (videoUrl && !/^https?:\/\//.test(videoUrl)) return fail(400, '视频链接无效', 400)
  if (coverUrl && !/^https?:\/\//.test(coverUrl)) return fail(400, '视频封面链接无效', 400)

  const result = await c.env.DB.prepare(
    `INSERT INTO posts (user_id, title, content, category_id, location, video_url, cover_url, status, view_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    userId, title, content, categoryId, String(b.location || '').trim().slice(0, 50) || null,
    videoUrl || null, coverUrl || null, status, viewCount
  ).run()
  const postId = result.meta?.last_row_id
  for (let index = 0; index < images.length; index++) {
    await c.env.DB.prepare('INSERT INTO post_images (post_id, url, sort) VALUES (?, ?, ?)')
      .bind(postId, images[index], index).run()
  }
  await replacePostTags(c.env, postId, tags)
  return c.json(ok({ id: postId }, '笔记已创建'), 201)
})

admin.put('/posts/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const b = await c.req.json().catch(() => ({}))
  const row = await c.env.DB.prepare('SELECT id, title, content, status, video_url FROM posts WHERE id = ?').bind(id).first()
  if (!row) return fail(404, '笔记不存在', 404)
  const status = b.status === undefined ? null : num(b.status, -1)
  const type = b.type === undefined ? null : num(b.type, -1)
  if (status !== null && ![0, 1, 2, 3].includes(status)) return fail(400, '笔记状态无效', 400)
  if (type !== null && ![1, 2].includes(type)) return fail(400, '笔记类型无效', 400)
  const viewCount = b.view_count === undefined ? null : Number(b.view_count)
  if (viewCount !== null && (!Number.isSafeInteger(viewCount) || viewCount < 0)) {
    return fail(400, '浏览量必须是非负整数', 400)
  }
  const title = b.title === undefined ? null : String(b.title).trim()
  const content = b.content === undefined ? null : String(b.content).trim()
  if (title !== null && (!title || title.length > 100)) return fail(400, '标题必填且不超过 100 个字符', 400)
  if (content !== null && content.length > 5000) return fail(400, '正文不能超过 5000 个字符', 400)
  const nextStatus = status ?? row.status
  const nextTitle = title ?? row.title
  const nextContent = content ?? row.content
  if (nextStatus === 0 && (!nextTitle || !nextContent)) {
    return fail(400, '已发布笔记需要标题和正文', 400)
  }

  const sets = []
  const params = []
  for (const [field, value] of [['title', title], ['content', content], ['status', status]]) {
    if (value !== null) { sets.push(`${field} = ?`); params.push(value) }
  }
  if (b.location !== undefined) { sets.push('location = ?'); params.push(String(b.location || '').trim().slice(0, 50) || null) }
  if (viewCount !== null) { sets.push('view_count = ?'); params.push(viewCount) }
  if (b.category_id !== undefined) {
    const categoryId = b.category_id == null || b.category_id === '' ? null : num(b.category_id, 0)
    if (categoryId && !await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?').bind(categoryId).first()) {
      return fail(400, '分类不存在', 400)
    }
    sets.push('category_id = ?')
    params.push(categoryId)
  }
  if (b.type !== undefined || b.video !== undefined || b.video_url !== undefined || b.cover_url !== undefined) {
    const nextType = type ?? (row.video_url ? 2 : 1)
    const video = b.video && typeof b.video === 'object' ? b.video : null
    const requestedUrl = b.video_url === undefined ? (video?.url || '') : String(b.video_url || '')
    const videoUrl = nextType === 2 ? requestedUrl : ''
    const coverUrl = nextType === 2
      ? String(video?.coverUrl || b.cover_url || (b.video_url === undefined ? row.cover_url || '' : ''))
      : ''
    if (videoUrl && !/^https?:\/\//.test(videoUrl)) return fail(400, '视频链接无效', 400)
    if (coverUrl && !/^https?:\/\//.test(coverUrl)) return fail(400, '视频封面链接无效', 400)
    if (nextType === 2 && (status ?? row.status) === 0 && !videoUrl) {
      return fail(400, '已发布的视频笔记需要视频文件', 400)
    }
    sets.push('video_url = ?', 'cover_url = ?')
    params.push(videoUrl || null, coverUrl || null)
  }
  if (b.images !== undefined && (!Array.isArray(b.images) || b.images.length > 18 ||
    b.images.some(url => typeof url !== 'string' || !/^https?:\/\//.test(url)))) {
    return fail(400, '图片链接无效或超过 18 张', 400)
  }
  const tags = b.tags === undefined ? null : normalizePostTags(b.tags)
  if (b.tags !== undefined && !tags) return fail(400, '标签最多 10 个，每个不超过 30 个字符', 400)
  if (!sets.length && b.images === undefined && b.tags === undefined) return fail(400, '无有效更新字段', 400)
  if (sets.length) {
    params.push(id)
    await c.env.DB.prepare(`UPDATE posts SET ${sets.join(', ')} WHERE id = ?`).bind(...params).run()
  }

  if (b.images !== undefined) {
    await c.env.DB.prepare('DELETE FROM post_images WHERE post_id = ?').bind(id).run()
    for (let index = 0; index < b.images.length; index++) {
      await c.env.DB.prepare('INSERT INTO post_images (post_id, url, sort) VALUES (?, ?, ?)')
        .bind(id, b.images[index], index).run()
    }
  }
  if (type === 2) await c.env.DB.prepare('DELETE FROM post_images WHERE post_id = ?').bind(id).run()
  if (tags !== null) await replacePostTags(c.env, id, tags)
  return c.json(ok({ id }, '笔记已更新'))
})

// 级联删除笔记：按依赖顺序清 post_images → post_tags → comments → likes → collections → posts（D1 无外键，应用层保一致性）
const deletePostCascade = async (env, id) => {
  for (const sql of [
    'DELETE FROM post_images WHERE post_id = ?',
    'DELETE FROM post_tags WHERE post_id = ?',
    'DELETE FROM comments WHERE post_id = ?',
    'DELETE FROM likes WHERE target_type = 1 AND target_id = ?',
    'DELETE FROM collections WHERE post_id = ?',
    'DELETE FROM posts WHERE id = ?'
  ]) {
    await env.DB.prepare(sql).bind(id).run()
  }
}

admin.delete('/posts/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const r = await c.env.DB.prepare('SELECT id FROM posts WHERE id = ?').bind(id).first()
  if (!r) return fail(404, '笔记不存在', 404)
  await deletePostCascade(c.env, id)
  return c.json(ok({ id }, '笔记已删除'))
})

admin.delete('/posts', async (c) => {
  const { ids } = await c.req.json().catch(() => ({}))
  if (!Array.isArray(ids) || !ids.length) return fail(400, '缺少 ids', 400)
  let deleted = 0
  for (const id of ids.map(n => num(n, 0)).filter(n => n > 0)) {
    await deletePostCascade(c.env, id)
    deleted++
  }
  return c.json(ok({ deleted }, `已删除 ${deleted} 篇笔记`))
})

// ---------- 笔记审核（PUT /admin/posts/:id/audit）----------
// status：0 已发布 / 1 草稿 / 2 待审核 / 3 未通过；自动写审核记录
admin.put('/posts/:id/audit', async (c) => {
  const id = num(c.req.param('id'), 0)
  const b = await c.req.json().catch(() => ({}))
  const status = num(b.status, -1)
  if (![0, 1, 2, 3].includes(status)) return fail(400, '无效的审核状态', 400)
  const row = await c.env.DB.prepare('SELECT id, title FROM posts WHERE id = ?').bind(id).first()
  if (!row) return fail(404, '笔记不存在', 404)
  await c.env.DB.prepare('UPDATE posts SET status = ? WHERE id = ?').bind(status, id).run()
  await c.env.DB.prepare(
    'INSERT INTO audit (admin_id, type, target_id, source, remark, status, audit_time) VALUES (?, 3, ?, 1, ?, ?, ?)'
  ).bind(
    c.get('auth').uid,
    id,
    b.remark || '',
    status === 0 ? 1 : status === 3 ? 2 : 0,
    new Date().toISOString()
  ).run()
  const message = status === 0 ? '审核通过，笔记已发布' : status === 3 ? '审核未通过' : '已更新审核状态'
  return c.json(ok({ id, status }, message))
})

// ============================================================
// 评论管理 + 评论审核
// ============================================================
admin.get('/comments', async (c) => {
  const { page, limit, offset } = pageOf(c)
  const kwUser = (c.req.query('user_display_id') || '').trim()
  const kwContent = (c.req.query('content') || '').trim()
  const postId = c.req.query('post_id')
  const commentId = c.req.query('id')
  const statusQ = c.req.query('status')
  const conds = ['1=1']
  const params = []
  if (kwUser) { conds.push('u.user_id LIKE ?'); params.push(`%${kwUser}%`) }
  if (kwContent) { conds.push('cm.content LIKE ?'); params.push(`%${kwContent}%`) }
  if (postId) { conds.push('cm.post_id = ?'); params.push(num(postId, 0)) }
  if (commentId) { conds.push('cm.id = ?'); params.push(num(commentId, 0)) }
  if (statusQ !== undefined && statusQ !== '') { conds.push('cm.status = ?'); params.push(num(statusQ, 0)) }
  const where = 'WHERE ' + conds.join(' AND ')
  const [cnt] = (await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM comments cm LEFT JOIN users u ON cm.user_id = u.id ${where}`
  ).bind(...params).all()).results
  const { results } = await c.env.DB.prepare(
    `SELECT cm.id, cm.post_id, cm.user_id, cm.content, cm.status, cm.created_at,
            u.id AS author_id, u.user_id AS user_display_id, u.nickname, u.avatar, u.verified,
            u.location AS user_location
       FROM comments cm LEFT JOIN users u ON cm.user_id = u.id
       ${where} ORDER BY cm.id DESC LIMIT ? OFFSET ?`
  ).bind(...params, limit, offset).all()
  return c.json(ok({
    data: results,
    pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) }
  }))
})

admin.put('/comments/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const b = await c.req.json().catch(() => ({}))
  const comment = await c.env.DB.prepare('SELECT id, post_id, content FROM comments WHERE id = ?').bind(id).first()
  if (!comment) return fail(404, '评论不存在', 404)

  const content = b.content === undefined ? comment.content : String(b.content).trim()
  const postId = b.post_id === undefined ? comment.post_id : num(b.post_id, 0)
  if (!content || content.length > 2000) return fail(400, '评论内容必填且不能超过 2000 个字符', 400)
  const post = await c.env.DB.prepare('SELECT id FROM posts WHERE id = ?').bind(postId).first()
  if (!post) return fail(400, '笔记不存在', 400)
  if (postId === comment.post_id && content === comment.content) return fail(400, '没有可更新的内容', 400)

  await c.env.DB.prepare('UPDATE comments SET content = ?, post_id = ? WHERE id = ?')
    .bind(content, postId, id).run()
  if (postId !== comment.post_id) {
    await c.env.DB.prepare('UPDATE posts SET comment_count = MAX(0, comment_count - 1) WHERE id = ?')
      .bind(comment.post_id).run()
    await c.env.DB.prepare('UPDATE posts SET comment_count = comment_count + 1 WHERE id = ?').bind(postId).run()
  }
  return c.json(ok({ id }, '评论已更新'))
})

admin.delete('/comments/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const r = await c.env.DB.prepare('SELECT post_id FROM comments WHERE id = ?').bind(id).first()
  if (!r) return fail(404, '评论不存在', 404)
  await c.env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(id).run()
  await c.env.DB.prepare('UPDATE posts SET comment_count = MAX(0, comment_count - 1) WHERE id = ?').bind(r.post_id).run()
  return c.json(ok({ id }, '评论已删除'))
})

admin.delete('/comments', async (c) => {
  const { ids } = await c.req.json().catch(() => ({}))
  if (!Array.isArray(ids) || !ids.length) return fail(400, '缺少 ids', 400)
  let deleted = 0
  for (const id of ids.map(n => num(n, 0)).filter(n => n > 0)) {
    const comment = await c.env.DB.prepare('SELECT post_id FROM comments WHERE id = ?').bind(id).first()
    const r = await c.env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(id).run()
    if (r.meta?.changes) {
      deleted++
      if (comment) {
        await c.env.DB.prepare('UPDATE posts SET comment_count = MAX(0, comment_count - 1) WHERE id = ?')
          .bind(comment.post_id).run()
      }
    }
  }
  return c.json(ok({ deleted }, `已删除 ${deleted} 条评论`))
})

admin.put('/comments/:id/audit', async (c) => {
  const id = num(c.req.param('id'), 0)
  const b = await c.req.json().catch(() => ({}))
  const status = num(b.status, -1)
  if (![0, 1, 2].includes(status)) return fail(400, '无效的审核状态', 400)
  const row = await c.env.DB.prepare('SELECT id FROM comments WHERE id = ?').bind(id).first()
  if (!row) return fail(404, '评论不存在', 404)
  await c.env.DB.prepare('UPDATE comments SET status = ? WHERE id = ?').bind(status, id).run()
  await c.env.DB.prepare(
    'INSERT INTO audit (admin_id, type, target_id, source, remark, status, audit_time) VALUES (?, 4, ?, 1, ?, ?, ?)'
  ).bind(
    c.get('auth').uid,
    id,
    b.remark || '',
    status === 1 ? 1 : status === 2 ? 2 : 0,
    new Date().toISOString()
  ).run()
  return c.json(ok({ id, status }, '评论审核完成'))
})

admin.get('/posts-audit/stats', async (c) => {
  const [row] = (await c.env.DB.prepare(
    'SELECT COUNT(*) AS pending FROM posts WHERE status = 2'
  ).all()).results
  return c.json(ok({ total: row.pending, pending: row.pending }))
})

admin.get('/comments-audit/stats', async (c) => {
  const [row] = (await c.env.DB.prepare(
    'SELECT COUNT(*) AS pending FROM comments WHERE status = 0'
  ).all()).results
  return c.json(ok({ total: row.pending, pending: row.pending }))
})

// ============================================================
// 分类 / 标签管理（V1 表直接 CRUD）
// ============================================================
admin.get('/categories', async (c) => {
  const allowedSort = ['id', 'name', 'category_title', 'post_count']
  const sortField = c.req.query('sortField')
  const sortOrder = c.req.query('sortOrder') === 'desc' ? 'DESC' : 'ASC'
  const orderBy = allowedSort.includes(sortField) ? sortField : 'id'
  const name = (c.req.query('name') || '').trim()
  const categoryTitle = (c.req.query('category_title') || '').trim()
  const conds = []
  const params = []
  if (name) { conds.push('c.name LIKE ?'); params.push(`%${name}%`) }
  if (categoryTitle) { conds.push('c.category_title LIKE ?'); params.push(`%${categoryTitle}%`) }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.name, c.title, c.category_title,
            (SELECT COUNT(*) FROM posts p WHERE p.category_id = c.id) AS post_count
       FROM categories c ${where} ORDER BY ${orderBy} ${sortOrder}`
  ).bind(...params).all()
  const total = results.length
  return c.json(ok({ data: results, pagination: { page: 1, limit: 100, total, pages: 1 } }))
})
admin.post('/categories', async (c) => {
  const b = await c.req.json().catch(() => ({}))
  const name = String(b.name || '').trim()
  const categoryTitle = String(b.category_title || '').trim()
  if (!name || !categoryTitle) return fail(400, '分类名与英文标题必填', 400)
  if (name.length > 50 || !/^[a-z]+$/.test(categoryTitle) || categoryTitle.length > 50) {
    return fail(400, '分类名最多 50 字，英文标题需为 1-50 位小写字母', 400)
  }
  try {
    const r = await c.env.DB.prepare('INSERT INTO categories (name, title, category_title) VALUES (?, ?, ?)')
      .bind(name, String(b.title || categoryTitle), categoryTitle).run()
    return c.json(ok({ id: r.meta?.last_row_id }, '分类已创建'), 201)
  } catch (e) {
    return fail(409, '分类名或英文标题重复', 409)
  }
})
admin.put('/categories/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const b = await c.req.json().catch(() => ({}))
  const sets = []
  const params = []
  for (const f of ['name', 'title', 'category_title']) {
    if (b[f] !== undefined) {
      const value = String(b[f]).trim()
      if (f === 'name' && (!value || value.length > 50)) return fail(400, '分类名必填且最多 50 字', 400)
      if (f === 'category_title' && (!/^[a-z]+$/.test(value) || value.length > 50)) {
        return fail(400, '英文标题需为 1-50 位小写字母', 400)
      }
      sets.push(`${f} = ?`)
      params.push(value)
    }
  }
  if (!sets.length) return fail(400, '无有效更新字段', 400)
  params.push(id)
  try {
    const r = await c.env.DB.prepare(`UPDATE categories SET ${sets.join(', ')} WHERE id = ?`).bind(...params).run()
    if (!r.meta?.changes) return fail(404, '分类不存在', 404)
    return c.json(ok({ id }, '分类已更新'))
  } catch {
    return fail(409, '分类名或英文标题重复', 409)
  }
})
admin.delete('/categories/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  await c.env.DB.prepare('UPDATE posts SET category_id = NULL WHERE category_id = ?').bind(id).run()
  const r = await c.env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(id).run()
  if (!r.meta?.changes) return fail(404, '分类不存在', 404)
  return c.json(ok({ id }, '分类已删除'))
})

admin.get('/tags', async (c) => {
  const { page, limit, offset } = pageOf(c)
  const kw = (c.req.query('name') || '').trim()
  const where = kw ? 'WHERE name LIKE ?' : ''
  const params = kw ? [`%${kw}%`] : []
  const [cnt] = (await c.env.DB.prepare(`SELECT COUNT(*) AS total FROM tags ${where}`).bind(...params).all()).results
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, use_count FROM tags ${where} ORDER BY use_count DESC, id DESC LIMIT ? OFFSET ?`
  ).bind(...params, limit, offset).all()
  return c.json(ok({ data: results, pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) } }))
})
admin.post('/tags', async (c) => {
  const b = await c.req.json().catch(() => ({}))
  const name = String(b.name || '').trim()
  if (!name || name.length > 30) return fail(400, '标签名必填且不能超过 30 个字符', 400)
  try {
    const r = await c.env.DB.prepare('INSERT INTO tags (name, use_count) VALUES (?, 0)').bind(name).run()
    return c.json(ok({ id: r.meta?.last_row_id }, '标签已创建'), 201)
  } catch {
    return fail(409, '标签已存在', 409)
  }
})
admin.put('/tags/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const b = await c.req.json().catch(() => ({}))
  if (b.name === undefined) return fail(400, '无有效更新字段', 400)
  const name = String(b.name).trim()
  if (!name || name.length > 30) return fail(400, '标签名必填且不能超过 30 个字符', 400)
  try {
    const r = await c.env.DB.prepare('UPDATE tags SET name = ? WHERE id = ?').bind(name, id).run()
    if (!r.meta?.changes) return fail(404, '标签不存在', 404)
    return c.json(ok({ id }, '标签已更新'))
  } catch {
    return fail(409, '标签已存在', 409)
  }
})
admin.delete('/tags/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  await c.env.DB.prepare('DELETE FROM post_tags WHERE tag_id = ?').bind(id).run()
  const r = await c.env.DB.prepare('DELETE FROM tags WHERE id = ?').bind(id).run()
  if (!r.meta?.changes) return fail(404, '标签不存在', 404)
  return c.json(ok({ id }, '标签已删除'))
})
admin.delete('/tags', async (c) => {
  const { ids } = await c.req.json().catch(() => ({}))
  if (!Array.isArray(ids) || !ids.length) return fail(400, '缺少 ids', 400)
  let deleted = 0
  for (const id of ids.map(n => num(n, 0)).filter(n => n > 0)) {
    await c.env.DB.prepare('DELETE FROM post_tags WHERE tag_id = ?').bind(id).run()
    const r = await c.env.DB.prepare('DELETE FROM tags WHERE id = ?').bind(id).run()
    if (r.meta?.changes) deleted++
  }
  return c.json(ok({ deleted }, `已删除 ${deleted} 个标签`))
})

// ============================================================
// 简单关联模块：点赞 / 收藏 / 关注 / 通知 / 会话（列表 + 单删/批删）
// 通用 CRUD 工厂，字段映射对齐各管理页 columns
// ============================================================
function crudRoutes({ path, list: listFn, del: delFn, name }) {
  admin.get(path, listFn)
  if (delFn) {
    admin.delete(`${path}/:id`, async (c) => {
      const id = num(c.req.param('id'), 0)
      const r = await delFn(c.env, id)
      if (!r) return fail(404, `${name}不存在`, 404)
      return c.json(ok({ id }, `${name}已删除`))
    })
    admin.delete(path, async (c) => {
      const { ids } = await c.req.json().catch(() => ({}))
      if (!Array.isArray(ids) || !ids.length) return fail(400, '缺少 ids', 400)
      let deleted = 0
      for (const id of ids.map(n => num(n, 0)).filter(n => n > 0)) {
        const r = await delFn(c.env, id)
        if (r) deleted++
      }
      return c.json(ok({ deleted }, `已删除 ${deleted} 条记录`))
    })
  }
}

// 点赞管理
crudRoutes({
  path: '/likes',
  name: '点赞',
  list: async (c) => {
    const { page, limit, offset } = pageOf(c)
    const kwUser = (c.req.query('user_display_id') || '').trim()
    const where = kwUser ? 'WHERE u.user_id LIKE ?' : ''
    const params = kwUser ? [`%${kwUser}%`] : []
    const [cnt] = (await c.env.DB.prepare(
      `SELECT COUNT(*) AS total FROM likes l LEFT JOIN users u ON l.user_id = u.id ${where}`
    ).bind(...params).all()).results
    const { results } = await c.env.DB.prepare(
      `SELECT l.id, l.target_type, l.target_id, l.created_at, u.id AS user_pk, u.user_id AS user_display_id, u.nickname,
              p.title AS post_title
         FROM likes l LEFT JOIN users u ON l.user_id = u.id
         LEFT JOIN posts p ON (l.target_type = 1 AND p.id = l.target_id)
         ${where} ORDER BY l.id DESC LIMIT ? OFFSET ?`
    ).bind(...params, limit, offset).all()
    return c.json(ok({ data: results, pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) } }))
  },
  del: async (env, id) => {
    const r = await env.DB.prepare('DELETE FROM likes WHERE id = ?').bind(id).run()
    return r.meta?.changes ? { id } : null
  }
})

// 收藏管理
crudRoutes({
  path: '/collections',
  name: '收藏',
  list: async (c) => {
    const { page, limit, offset } = pageOf(c)
    const kwUser = (c.req.query('user_display_id') || '').trim()
    const where = kwUser ? 'WHERE u.user_id LIKE ?' : ''
    const params = kwUser ? [`%${kwUser}%`] : []
    const [cnt] = (await c.env.DB.prepare(
      `SELECT COUNT(*) AS total FROM collections cl LEFT JOIN users u ON cl.user_id = u.id ${where}`
    ).bind(...params).all()).results
    const { results } = await c.env.DB.prepare(
      `SELECT cl.id, cl.post_id, cl.created_at, u.id AS user_pk, u.user_id AS user_display_id, u.nickname,
              p.title AS post_title
         FROM collections cl LEFT JOIN users u ON cl.user_id = u.id
         LEFT JOIN posts p ON p.id = cl.post_id
         ${where} ORDER BY cl.id DESC LIMIT ? OFFSET ?`
    ).bind(...params, limit, offset).all()
    return c.json(ok({ data: results, pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) } }))
  },
  del: async (env, id) => {
    const r = await env.DB.prepare('DELETE FROM collections WHERE id = ?').bind(id).run()
    return r.meta?.changes ? { id } : null
  }
})

// 关注管理
crudRoutes({
  path: '/follows',
  name: '关注',
  list: async (c) => {
    const { page, limit, offset } = pageOf(c)
    const kw = (c.req.query('follower_display_id') || c.req.query('following_display_id') || '').trim()
    const where = kw ? 'WHERE fu.user_id LIKE ? OR tu.user_id LIKE ?' : ''
    const params = kw ? [`%${kw}%`, `%${kw}%`] : []
    const [cnt] = (await c.env.DB.prepare(
      `SELECT COUNT(*) AS total FROM follows f LEFT JOIN users fu ON f.follower_id = fu.id LEFT JOIN users tu ON f.following_id = tu.id ${where}`
    ).bind(...params).all()).results
    const { results } = await c.env.DB.prepare(
      `SELECT f.id, f.created_at,
              fu.id AS follower_pk, fu.user_id AS follower_display_id, fu.nickname AS follower_nickname,
              tu.id AS following_pk, tu.user_id AS following_display_id, tu.nickname AS following_nickname
         FROM follows f LEFT JOIN users fu ON f.follower_id = fu.id LEFT JOIN users tu ON f.following_id = tu.id
         ${where} ORDER BY f.id DESC LIMIT ? OFFSET ?`
    ).bind(...params, limit, offset).all()
    return c.json(ok({ data: results, pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) } }))
  },
  del: async (env, id) => {
    const r = await env.DB.prepare('DELETE FROM follows WHERE id = ?').bind(id).run()
    return r.meta?.changes ? { id } : null
  }
})

// 通知管理（管理员可发系统通知）
admin.get('/notifications', async (c) => {
  const { page, limit, offset } = pageOf(c)
  const kwUser = (c.req.query('user_display_id') || '').trim()
  const title = (c.req.query('title') || '').trim()
  const conds = []
  const params = []
  if (kwUser) { conds.push('u.user_id LIKE ?'); params.push(`%${kwUser}%`) }
  if (title) { conds.push('n.title LIKE ?'); params.push(`%${title}%`) }
  if (c.req.query('type') !== undefined && c.req.query('type') !== '') {
    conds.push('n.type = ?')
    params.push(num(c.req.query('type'), -1))
  }
  if (c.req.query('is_read') !== undefined && c.req.query('is_read') !== '') {
    conds.push('n.is_read = ?')
    params.push(num(c.req.query('is_read'), -1))
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
  const [cnt] = (await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM notifications n LEFT JOIN users u ON n.user_id = u.id ${where}`
  ).bind(...params).all()).results
  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.type, n.title, n.content, n.target_id, n.sender_id, n.is_read, n.created_at,
            u.id AS user_pk, u.user_id AS user_display_id, u.nickname
       FROM notifications n LEFT JOIN users u ON n.user_id = u.id
       ${where} ORDER BY n.id DESC LIMIT ? OFFSET ?`
  ).bind(...params, limit, offset).all()
  return c.json(ok({ data: results, pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) } }))
})
admin.post('/notifications', async (c) => {
  const b = await c.req.json().catch(() => ({}))
  const recipient = String(b.user_id || '').trim()
  const userId = num(recipient, 0)
  const title = String(b.title || '').trim()
  if (!recipient || !title) return fail(400, '接收者与标题必填', 400)
  if (title.length > 100) return fail(400, '通知标题不能超过 100 个字符', 400)
  const u = await c.env.DB.prepare('SELECT id FROM users WHERE id = ? OR user_id = ?')
    .bind(userId, recipient).first()
  if (!u) return fail(404, '接收用户不存在', 404)
  const r = await c.env.DB.prepare(
    'INSERT INTO notifications (user_id, sender_id, type, title, content, target_id) VALUES (?, ?, 0, ?, ?, NULL)'
  ).bind(u.id, c.get('auth').uid, title, String(b.content || '').slice(0, 500)).run()
  return c.json(ok({ id: r.meta?.last_row_id }, '系统通知已发送'), 201)
})
admin.delete('/notifications/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const r = await c.env.DB.prepare('DELETE FROM notifications WHERE id = ?').bind(id).run()
  if (!r.meta?.changes) return fail(404, '通知不存在', 404)
  return c.json(ok({ id }, '通知已删除'))
})
admin.delete('/notifications', async (c) => {
  const { ids } = await c.req.json().catch(() => ({}))
  if (!Array.isArray(ids) || !ids.length) return fail(400, '缺少 ids', 400)
  let deleted = 0
  for (const id of ids.map(n => num(n, 0)).filter(n => n > 0)) {
    const r = await c.env.DB.prepare('DELETE FROM notifications WHERE id = ?').bind(id).run()
    if (r.meta?.changes) deleted++
  }
  return c.json(ok({ deleted }, `已删除 ${deleted} 条通知`))
})

// 会话管理（用户登录会话；吊销即强制下线）
admin.get('/sessions', async (c) => {
  const { page, limit, offset } = pageOf(c)
  const kwUser = (c.req.query('user_display_id') || '').trim()
  const conds = []
  const params = []
  if (kwUser) { conds.push('u.user_id LIKE ?'); params.push(`%${kwUser}%`) }
  if (c.req.query('is_active') !== undefined && c.req.query('is_active') !== '') {
    conds.push('s.is_active = ?')
    params.push(num(c.req.query('is_active'), -1))
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
  const [cnt] = (await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM user_sessions s LEFT JOIN users u ON s.user_id = u.id ${where}`
  ).bind(...params).all()).results
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.token_id, s.expires_at, s.is_active, s.created_at,
            u.id AS user_pk, u.user_id AS user_display_id, u.nickname
       FROM user_sessions s LEFT JOIN users u ON s.user_id = u.id
       ${where} ORDER BY s.id DESC LIMIT ? OFFSET ?`
  ).bind(...params, limit, offset).all()
  return c.json(ok({
    data: results.map(r => ({ ...r, token_id: String(r.token_id || '').slice(0, 8) + '…' })),
    pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) }
  }))
})
admin.delete('/sessions/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const r = await c.env.DB.prepare('UPDATE user_sessions SET is_active = 0 WHERE id = ?').bind(id).run()
  if (!r.meta?.changes) return fail(404, '会话不存在', 404)
  return c.json(ok({ id }, '会话已吊销（该设备强制下线）'))
})
admin.delete('/sessions', async (c) => {
  const { ids } = await c.req.json().catch(() => ({}))
  if (!Array.isArray(ids) || !ids.length) return fail(400, '缺少 ids', 400)
  let deleted = 0
  for (const id of ids.map(n => num(n, 0)).filter(n => n > 0)) {
    const r = await c.env.DB.prepare('UPDATE user_sessions SET is_active = 0 WHERE id = ?').bind(id).run()
    if (r.meta?.changes) deleted++
  }
  return c.json(ok({ deleted }, `已吊销 ${deleted} 个会话`))
})

// ============================================================
// 管理员账号模块（V3 单管理员模型）
// 列表 = 唯一管理员；创建/更新/删除 = 明确拒绝（唯一管理员机制不可绕过）
// ============================================================
admin.get('/admins', async (c) => {
  const r = await c.env.DB.prepare(
    'SELECT id, user_id, nickname, avatar, is_admin, created_at FROM users WHERE is_admin = 1'
  ).first()
  const list = r ? [{ ...r, username: r.user_id, role: '唯一管理员（首个注册账号）' }] : []
  return c.json(ok({ data: list, pagination: { page: 1, limit: 20, total: list.length, pages: 1 } }))
})
admin.post('/admins', (c) => fail(400, '本站为唯一管理员机制：部署后首个注册账号自动成为管理员，不支持添加其他管理员', 400))
admin.put('/admins/:id', (c) => fail(400, '唯一管理员信息请通过个人资料修改（普通用户接口）', 400))
admin.delete('/admins/:id', (c) => fail(400, '唯一管理员不可删除（如需更换管理员，请联系站点所有者重置数据库）', 400))

// 管理员会话（复用 user_sessions，取管理员的会话视图）
admin.get('/admin-sessions', async (c) => {
  const { page, limit, offset } = pageOf(c)
  const kw = (c.req.query('username') || '').trim()
  const conds = ['u.is_admin = 1']
  const params = []
  if (kw) { conds.push('u.user_id LIKE ?'); params.push(`%${kw}%`) }
  if (c.req.query('is_active') !== undefined && c.req.query('is_active') !== '') {
    conds.push('s.is_active = ?')
    params.push(num(c.req.query('is_active'), -1))
  }
  const where = `WHERE ${conds.join(' AND ')}`
  const [cnt] = (await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM user_sessions s JOIN users u ON s.user_id = u.id ${where}`
  ).bind(...params).all()).results
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.token_id, s.expires_at, s.is_active, s.created_at,
            u.id AS admin_pk, u.user_id, u.nickname
       FROM user_sessions s JOIN users u ON s.user_id = u.id
       ${where} ORDER BY s.id DESC LIMIT ? OFFSET ?`
  ).bind(...params, limit, offset).all()
  return c.json(ok({
    data: results.map(r => ({ ...r, token_id: String(r.token_id || '').slice(0, 8) + '…' })),
    pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) }
  }))
})
admin.delete('/admin-sessions/:id', async (c) => {
  const id = num(c.req.param('id'), 0)
  const r = await c.env.DB.prepare('UPDATE user_sessions SET is_active = 0 WHERE id = ?').bind(id).run()
  if (!r.meta?.changes) return fail(404, '会话不存在', 404)
  return c.json(ok({ id }, '会话已吊销'))
})
admin.delete('/admin-sessions', async (c) => {
  const { ids } = await c.req.json().catch(() => ({}))
  if (!Array.isArray(ids) || !ids.length) return fail(400, '缺少 ids', 400)
  let revoked = 0
  for (const id of ids.map(value => num(value, 0)).filter(value => value > 0)) {
    const result = await c.env.DB.prepare(
      'UPDATE user_sessions SET is_active = 0 WHERE id = ? AND user_id IN (SELECT id FROM users WHERE is_admin = 1)'
    ).bind(id).run()
    if (result.meta?.changes) revoked++
  }
  return c.json(ok({ revoked }, `已吊销 ${revoked} 个管理员会话`))
})

// ============================================================
// 审核记录（GET /admin/audit）
// ============================================================
admin.get('/audit', async (c) => {
  const { page, limit, offset } = pageOf(c)
  const typeQ = c.req.query('type')
  const statusQ = c.req.query('status')
  const conds = ['1=1']
  const params = []
  if (typeQ !== undefined && typeQ !== '') { conds.push('a.type = ?'); params.push(num(typeQ, 0)) }
  if (statusQ !== undefined && statusQ !== '') { conds.push('a.status = ?'); params.push(num(statusQ, 0)) }
  const where = 'WHERE ' + conds.join(' AND ')
  const [cnt] = (await c.env.DB.prepare(`SELECT COUNT(*) AS total FROM audit a ${where}`).bind(...params).all()).results
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.admin_id, a.type, a.target_id, a.source, a.remark, a.status, a.created_at, a.audit_time,
            u.nickname AS admin_nickname
       FROM audit a LEFT JOIN users u ON a.admin_id = u.id
       ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`
  ).bind(...params, limit, offset).all()
  return c.json(ok({ data: results, pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) } }))
})

admin.get('/audit/stats', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT status, COUNT(*) AS cnt FROM audit GROUP BY status'
  ).all()
  const stats = { total: 0, pending: 0, approved: 0, rejected: 0 }
  for (const row of results) {
    stats.total += row.cnt
    if (row.status === 0) stats.pending += row.cnt
    else if (row.status === 1) stats.approved += row.cnt
    else if (row.status === 2) stats.rejected += row.cnt
  }
  return c.json(ok(stats))
})

// ============================================================
// 举报工单（列表 / 统计 / 处理）
// ============================================================
admin.get('/reports', async (c) => {
  const { page, limit, offset } = pageOf(c)
  const statusQ = c.req.query('status')
  const kw = (c.req.query('reporter_display_id') || '').trim()
  const conds = ['1=1']
  const params = []
  if (statusQ !== undefined && statusQ !== '') { conds.push('r.status = ?'); params.push(num(statusQ, 0)) }
  if (kw) { conds.push('u.user_id LIKE ?'); params.push(`%${kw}%`) }
  const where = 'WHERE ' + conds.join(' AND ')
  const [cnt] = (await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM reports r LEFT JOIN users u ON r.reporter_id = u.id ${where}`
  ).bind(...params).all()).results
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.target_type, r.target_id, r.reason, r.detail, r.status, r.handle_note, r.created_at, r.handled_at,
            u.id AS reporter_pk, u.user_id AS reporter_display_id, u.nickname AS reporter_nickname,
            p.title AS post_title
       FROM reports r LEFT JOIN users u ON r.reporter_id = u.id
       LEFT JOIN posts p ON (r.target_type = 1 AND p.id = r.target_id)
       ${where} ORDER BY r.id DESC LIMIT ? OFFSET ?`
  ).bind(...params, limit, offset).all()
  return c.json(ok({ data: results, pagination: { page, limit, total: cnt.total, pages: Math.ceil(cnt.total / limit) } }))
})

admin.get('/reports/stats', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT status, COUNT(*) AS cnt FROM reports GROUP BY status'
  ).all()
  const stats = { total: 0, pending: 0, violated: 0, dismissed: 0 }
  for (const r of results) {
    stats.total += r.cnt
    if (r.status === 0) stats.pending += r.cnt
    else if (r.status === 1) stats.violated += r.cnt
    else if (r.status === 2) stats.dismissed += r.cnt
  }
  return c.json(ok(stats))
})

// 处理举报：status 1=违规（连带删除/下架目标），2=不违规（恢复）
admin.put('/reports/:id/process', async (c) => {
  const id = num(c.req.param('id'), 0)
  const b = await c.req.json().catch(() => ({}))
  const status = num(b.status, -1)
  if (![1, 2].includes(status)) return fail(400, '处理结果只能为 1（违规）或 2（不违规）', 400)
  const row = await c.env.DB.prepare('SELECT id, target_type, target_id FROM reports WHERE id = ?').bind(id).first()
  if (!row) return fail(404, '举报工单不存在', 404)

  await c.env.DB.prepare(
    'UPDATE reports SET status = ?, handle_note = ?, handled_at = ? WHERE id = ?'
  ).bind(status, String(b.handle_note || '').slice(0, 200), new Date().toISOString(), id).run()

  // 违规处理：下架目标（笔记→status 2 待审核/评论→删除）；不违规：不动内容
  if (status === 1) {
    if (row.target_type === 1) {
      await c.env.DB.prepare('UPDATE posts SET status = 2 WHERE id = ?').bind(row.target_id).run()
    } else if (row.target_type === 2) {
      const cm = await c.env.DB.prepare('SELECT post_id FROM comments WHERE id = ?').bind(row.target_id).first()
      await c.env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(row.target_id).run()
      if (cm) await c.env.DB.prepare('UPDATE posts SET comment_count = MAX(0, comment_count - 1) WHERE id = ?').bind(cm.post_id).run()
    }
    await c.env.DB.prepare(
      'INSERT INTO audit (admin_id, type, target_id, source, remark, status, audit_time) VALUES (?, ?, ?, 2, ?, 1, ?)'
    ).bind(c.get('auth').uid, row.target_type === 1 ? 3 : 4, row.target_id, `举报成立：${b.handle_note || ''}`, new Date().toISOString()).run()
  }
  return c.json(ok({ id, status }, status === 1 ? '已判定违规并处理目标内容' : '已判定不违规'))
})

// 用户端举报提交入口（管理侧配套，登录用户即可用）
export { admin }
