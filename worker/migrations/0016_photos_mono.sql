-- 照片黑白滤镜开关：1 = 前台以黑白显示，0（默认）= 原图彩色。
-- CMS 相册管理里每张照片旁的对比度按钮切换这一列；公开 /api/albums 会下发该字段。
ALTER TABLE photos ADD COLUMN mono INTEGER NOT NULL DEFAULT 0;
