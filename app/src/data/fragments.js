// REVERIE 碎片数据：读取构建期从 CMS API 拉取的快照（content/fragments.json）。
// 快照由 scripts/fetch-content.mjs 在构建前生成，仓库内保留最近一次成功版本作为兜底。

import content from './content/fragments.json';

const fragments = (content && Array.isArray(content.fragments)) ? content.fragments : [];

export const reverieFragments = fragments;
