# 春至主站和模块路由 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 首页直接显示春至；听歌记用同一套导航，两个视图共用 `/music/`。已发出的链接仍可读。

**Architecture:** GitHub Pages 在固定目录提供真实的 index.html。主站从一份模板构建，页面和数据使用分开的基址，兼容页只替换浏览器地址。听歌记按需加载，不把阅读状态写进新链接。

**Tech Stack:** ES modules、原有听歌记 React 运行时、esbuild、Node test、Playwright。

## 1. 地址与兼容入口

- 在 `news/routes.test.mjs` 固定模块映射、嵌套站点基址、旧参数与锚点的样例，先运行 `node --test routes.test.mjs`。
- 在 `news/routes.js` 和 `news/build.mjs` 维护页面清单，生成根目录、目录入口、旧页面跳转和 sitemap。`/news/` 下的 JSON、RSS、ICS 文件不迁移，既有 GUID 与 UID 不变。
- 日历、补片、我蹲的使用 `/calendar/`、`/archive/`、`/following/`。速读、名场面、小报、搜索使用 `/highlights/`、`/moments/`、`/reports/`、`/search/`。其余静态页面移入对应目录。

## 2. 听歌记

- 从原根页面保留歌单、解读、快照、顺延和出处，抽出到 `news/music.js` 及其样式。用主站表头和阅读设置代替第二套站点导航。
- `news/listening.js` 只加载首页所需的更新记录。主站在需要时打开解读；`#playlist`、`#journal`、旧单篇和快照定位转换后清理地址。

## 3. 集成和验收

- 调整 `news/app.js`、`news/studio.js`、`news/discover-view.js` 的导航和前进后退；统一图片、SVG、数据和子页链接基址。更新 `README.md` 与阅读指引。
- 从 `news/` 运行 `node build.mjs`、`npm test`、`npm run check:channels`、`node qa.cjs`。测试实际目录入口、刷新、后退、旧片单短码、心愿、听歌记两个视图与主题，检查 320、390 和桌面尺寸。再次构建不应产生额外差异。
