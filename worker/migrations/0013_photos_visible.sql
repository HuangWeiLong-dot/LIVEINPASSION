-- 照片"显影"开关：1 = 在前台站点展示（默认），0 = 收起来不展示。
-- CMS 相册管理里每张照片旁的显影按钮切换这一列；公开 /api/albums 只下发可见照片。
ALTER TABLE photos ADD COLUMN visible INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_photos_visible ON photos(visible);
