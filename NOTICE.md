# 组件与用途

MediaCrawler 版权所有 © 2024 relakkes@gmail.com，采用非商业学习使用许可证 1.1，来源为 NanmiCoder/MediaCrawler。本构建将该组件用于非商业学习。上游许可证要求保留版权与许可声明，商业用途须取得版权人书面同意。完整许可在源码 `integrations/MediaCrawler/LICENSE`，分发包同时附有 `MediaCrawler-LICENSE.txt`。

Luz-Crawl 的页面提取与元素操作函数来自本机 `D:/Codes/Luz-Crawl`。上游采用 PolyForm Noncommercial，来源摘要与许可随 `vendor` 提供。分发包同时附有 `Luz-Crawl-LICENSE.txt`。

Vue、Element Plus、Electron、MCP SDK 和随包运行时沿用各自许可。用户账号、密钥、采集记录及测试数据位于程序包之外。
客户表 Excel 导出使用 write-excel-file 4.1.1 和 fflate 0.8.2，均采用 MIT 许可证，完整许可随依赖分发。
网页采集内置 LuzCrawl 3.7.0 的页面提取函数和扩展图标。桌面适配层使用独立的扩展内容脚本、持久分区和本地消息连接。原始授权与变更说明随包保存在 `app/resources/integrations/luzcrawl-extension`。应用窗口、侧栏和启动器使用项目自有标识。

`ui/vendor/auto-publish-payload.js` 为 auto-publish 的原版 `extension/shared/payload.js`，版权为 © 2026 xiaoliangliang，使用 MIT 许可证。Dealer 的 `creator-payload.js` 统一全角井号后直接调用其本地话题清理、去重和格式化函数。完整许可位于 `vendor/publish-sources/auto-publish-MIT.txt`。[固定版本源码](https://github.com/xiaoliangliang/auto-publish/blob/ce5c3b46c96f5b28eb3c0823398ffac3ed652e93/extension/shared/payload.js)

`src/creator-editor.mjs` 使用 MultiPost-Extension 的小红书和抖音图文创作页配置。`vendor/publish-sources/multipost-douyin-text.mjs` 适配同一版本抖音图文编辑器的标题和正文填写代码。Dealer 增加账号与标签核对、已有文字保护和填入结果回读。该项目使用 Apache License 2.0，完整许可位于 `vendor/publish-sources/MultiPost-Extension-Apache-2.0.txt`。[入口配置](https://github.com/leaperone/MultiPost-Extension/blob/5522ca01100a58572de3a652aebd7851f5fa648a/src/sync/dynamic.ts) · [填表源文件](https://github.com/leaperone/MultiPost-Extension/blob/5522ca01100a58572de3a652aebd7851f5fa648a/src/sync/dynamic/douyin.ts)

`vendor/rivescript/src` 随包提供 RiveScript-JS v2.2.1 的原版匹配引擎，版权为 © 2020 Noah Petherbridge，使用 MIT 许可证。完整许可位于 `vendor/rivescript/LICENSE`。使用的 Node 文件枚举依赖为 fs-readdir-recursive 1.1.0，许可随该 npm 依赖分发。Dealer 通过引擎处理各账号的中文关键词，规则和回复正文均按纯文本输入。[引擎固定版本源码](https://github.com/aichaos/rivescript-js/tree/384fafe175b386c369345d669f9ccbae5291bd6c)

