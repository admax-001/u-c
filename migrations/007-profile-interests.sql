-- 007：持久化个人资料页可编辑的兴趣标签
ALTER TABLE users ADD COLUMN interests TEXT NOT NULL DEFAULT '[]';
