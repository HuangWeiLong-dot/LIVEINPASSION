// 由仓库根 index.html 的 L5618-L5652 逐字搬运（只加了 export 与 CDN_BASE 的 import）。
// 照片文件名里的 YYYYMM_N 是排序与月份分组的唯一依据，别改这两个函数的规则。
import { CDN_BASE } from './cdn.js';

// PHOTOGRAPHY 的主角：沉浸式拼贴页（/photography）只展示这位摄影师的作品；
// 其他摄影师的相册走旧版窗户墙（/photography/archive）。
export const PHOTO_OWNER = 'HuangWeiLong';

// 文件名里的日期（202605_17.jpg → 2026.05；20260508_024939 → 2026.05.08）。
// 只用于灯箱下方那行展示，不参与排序（排序仍走 sortPhotos）。
export function photoDate(filename) {
    if (!filename) return '';
    const match = filename.match(/(\d{4})(\d{2})(\d{2})?/);
    if (!match) return '';
    return match[3] ? `${match[1]}.${match[2]}.${match[3]}` : `${match[1]}.${match[2]}`;
}

// CMS 上传时间（D1 created_at，"YYYY-MM-DD HH:MM:SS" UTC）→ 北京时间 "YYYY.MM.DD"。
// 文件名里解析不出日期时，灯箱用它兜底显示。
export function uploadDate(iso) {
    if (!iso) return '';
    const s = String(iso).trim();
    const d = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)
        ? new Date(s.replace(' ', 'T') + 'Z')
        : new Date(s);
    if (isNaN(d)) return '';
    const bj = new Date(d.getTime() + 8 * 60 * 60 * 1000);
    const p2 = (n) => String(n).padStart(2, '0');
    return `${bj.getUTCFullYear()}.${p2(bj.getUTCMonth() + 1)}.${p2(bj.getUTCDate())}`;
}

// 照片展示名 = 文件名去掉扩展名（CMS 里可改名，photography 默认 <人名>_<YYYYMMDD>_<序号>）。
export function photoName(filename) {
    if (!filename) return '';
    const dot = filename.lastIndexOf('.');
    return dot > 0 ? filename.slice(0, dot) : filename;
}

// 辅助函数：按年份月份排序
export function sortPhotos(photos) {
    return photos.sort((a, b) => {
        const dateA = a.filename.match(/(\d{4})(\d{2})_(\d+)/);
        const dateB = b.filename.match(/(\d{4})(\d{2})_(\d+)/);
        if (!dateA || !dateB) return 0;
        const yearA = parseInt(dateA[1]);
        const yearB = parseInt(dateB[1]);
        const monthA = parseInt(dateA[2]);
        const monthB = parseInt(dateB[2]);
        const numA = parseInt(dateA[3]);
        const numB = parseInt(dateB[3]);
        if (yearA !== yearB) return yearB - yearA;
        if (monthA !== monthB) return monthB - monthA;
        return numB - numA;
    });
}

// 辅助函数：生成画廊数据
export function generateGalleryData(folder, compressedFolder, filenames, shouldSort = true) {
    const photos = filenames.map(filename => {
        return {
            filename: filename,
            src: `${CDN_BASE}/${compressedFolder}/${filename}`,
            fullSrc: `${CDN_BASE}/${folder}/${filename}`
        };
    });
    const sorted = shouldSort ? sortPhotos(photos) : photos;
    return sorted.map((p, idx) => ({
        id: idx + 1,
        filename: p.filename,
        src: p.src,
        fullSrc: p.fullSrc
    }));
}
