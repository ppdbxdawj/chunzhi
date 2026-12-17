# 春至 · 青白云窗 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 把[两端设计稿与全站方案](2026-12-17-cloud-window-design.md)落实到首页、阅读路径、独立页面和两类分享图，保持已有链接与阅读记录。

**Architecture:** 保留静态 HTML、原生模块与现有路由。共享材质变量，收拢旧的覆盖规则；首页由现有入口打包，独立页面显式引入共享样式，两套分享图仍各自绘制。

**Tech Stack:** Node.js 20+、esbuild、CSS、WebP、SVG、Canvas 2D、node:test，端到端沿用项目已有 Playwright 脚本。

---

这是待执行清单。以下路径及命令相对 `news/`。先按 [AGENTS.md](../../AGENTS.md) 打开[原图](../../documents/designs/soft-altitude.jpg)和[规范](../../documents/designs/soft-altitude_design_system.md)。逐阶段比对变更，只改视觉相关源文件与对应构建产物。不要重生成数据、订阅或依赖清单；提交、推送和发布单独确认。

### 1. 固定验收样本和行为

- [ ] 记录 `git status --short`，执行 `npm test`、`npm run check:channels`，保留原有异常。按 [README](../../README.md#运行与测试) 从仓库根目录运行 `python3 -m http.server 8080`，取 `http://localhost:8080/news/` 的手机与桌面基线。
- [ ] 扩展 `qa.cjs`：固定测试时钟为 `2026-12-17T09:35:00+08:00`，仅在测试中提供 `show-cook`、`detail-company` 对应样本。分别模拟只有预告、只有二创、无新帖、网络失败、过期。不能靠当天线上数据通过断言。
- [ ] 先用以下断言验证新构图在旧版上失败。每个用例开新页面，保留现有 `data-act` 行为。

```js
await page.setViewportSize({ width: 390, height: 844 })
await page.locator('.hero .cloudPair').waitFor({ state: 'visible', timeout: 3000 })
await page.locator('.hero [data-act="panorama"]').click()
assert.match(await page.locator('.panorama img').getAttribute('src'), /summer\.webp/)
await page.keyboard.press('Escape')
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
```

### 2. 先调一扇窗，再复用材质

- [ ] 新建 `cloud-materials.css`，定义昼夜变量与外壳、内托、凸面主按钮、内凹槽和 `:focus-visible`。按 `comfort.js` 的 `html[data-theme="night"]`、`html[data-size="large"]` 生效，不增加偏好键。先完成无模糊版本，再用 `@supports` 增强。
- [ ] 在 `build.mjs` 的 CSS 输入中先引入共享变量。把 `celadon.css` 中的旧信笺主题替换为云窗规则，清理 `coast.css`、`desk.css`、`reading.css`、`style.css`、`comfort.css`、`discovery.css` 中冲突的同名样式，保留布局与焦点行为。不要在末尾再叠一层全局覆盖。
- [ ] 在 `index.html` 为主视觉单独设置 `img.cloudPair`，宽高 1280 × 720，使用审核过的本地 WebP；把 `summer.webp` 保留为 `button[data-act="panorama"]` 里的 `.art`，主图优先预载，避免两张图同时抢首屏。不要把参考板或整张设计稿引入运行时。`mark.svg` 在 32px 仍要可辨。
- [ ] `index.html` 在 `#notices` 外直接写入[固定心愿](../../AGENTS.md#不可自动更改的核心主题)。`app.js` 的 `updateTodayLead()` 只根据可核实内容更新下方导读与去向，不碰 `#slogan`。`panorama` 从相框取图，`closer` 继续放大原画。保留 `#catchTab`、`#mobStatus`、`#primaryNav`、`#sheet` 与事件委托。避免在固定底栏的祖先使用 `transform`、`filter`、`backdrop-filter`；玻璃效果放在不接收点击的伪元素上。
- [ ] `npm run build` 后检查 `front.css`、`front.js`、`source-view.js` 的实际差异，勿手改。运行 `npm run qa`，确认上述新增断言通过，在 320、390 和 1360px 宽验证搜索、原画、预告、日夜开关与底栏可点。确认 CSP 无内联违规。

### 3. 模板与独立页面

- [ ] 在 `app.js`、`brief.js`、`discover-view.js`、`studio.js` 里把长列表改成共用阅读面，保留链接、核对依据与折叠控件。`node --test discovery.test.mjs brief.test.mjs issues.test.mjs` 应全通过；重新构建后检查搜索「蒜苗原片」、小报跨期返回、收藏重载和赛果默认折叠。
- [ ] `postcard.html`、`postcard.css`、`postcard.js` 先测旧链接 `postcard.html?s=2.1wlntht.0elnmxb.07keyu8`，再改相框、题签和进度。沿用 `cards.js` 短码，不按当前数组顺序重新编号。运行 `node card-qa.cjs http://localhost:8080/news/`，验证三组七步、勾选、调序、换封面、复制和旧链回读。
- [ ] `milestones.html`、`hot.html`、`watch.html` 通过 `extras.css` 复用材质；`sources.html`、`about.html`、`agent/index.html`、`agent/push.html` 对应 `sources.css`、`about.css`、`agent/agent.css`、`agent/push.css`。检查各自样式加载顺序、相对路径、日夜偏好、长链接和复制反馈，不能以首页截图代验。

### 4. 分享与交付

- [ ] 先跑 `npm run test:poster` 记录基线。`poster.js` 使用本地 `spring.svg` 和现有绘图能力，`card-art.js` 原样裁切 `postcards.webp` 四个象限。两者分别画云白底、细银边和深青字，保留 1080 × 1440 画幅和二维码四模块白边，不增加远程图片请求。
- [ ] 重跑 `npm run test:poster` 和片单回归。对两套成图分别检查长标题、署名、原始尺寸及 540、390、320px 缩图解码，逐一比对实际链接。依赖缺失或解码器跳过时记录「未验」，不能以生成图片代替扫码通过。
- [ ] `npm run build && npm test && npm run check:channels && git diff --check`。将 390 × 844 和桌面截图与参考板并排，复核无图、无模糊、夜间、大字号、键盘焦点、底栏与安全区。运行 `git status --short` 核实仅含预期改动。
