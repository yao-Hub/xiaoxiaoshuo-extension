# 小小小说 VS Code 插件上下文

## 定位

- 仓库：[yao-Hub/xiaoxiaoshuo-extension](https://github.com/yao-Hub/xiaoxiaoshuo-extension)。
- 插件市场名称：小小小说。
- 当前版本以 `package.json` 为准。
- VS Code 引擎要求以 `package.json` 的 `engines.vscode` 为准。
- GitHub 仓库：`https://github.com/yao-Hub/xiaoxiaoshuo-extension`。

## 功能

- 在视图输入框搜索书名或输入小说网址。
- 支持章节目录和正文阅读。
- 阅读页支持顶部/底部上一章、下一章、目录、返回、前进、刷新和加载进度。
- 支持搜索历史、阅读历史和历史管理；条目可点击跳转。
- 支持书架上传本地 TXT，自动识别 UTF-8、UTF-16、GB18030 编码并拆分章节。
- 本地小说导入成功后上报 `local_upload`。
- 搜索结果优先精确匹配，并尽量按来源可用性排序。
- 来源较慢时显示“正在搜索”，支持先到先展示。
- 请求过程中返回必须中断请求。

## 来源与展示

- 来源展示使用网站名称。
- 成人来源仅显示“站点1、站点2”等隐藏名称。
- README 不出现成人站点名称。
- 代码禁止添加“成人内容来源”等明确注释。
- 来源能力和状态以服务端 `/api/sources` 和当前实现为准。

## 工程结构

- `src/extension.js`：扩展激活、命令、侧栏注册。
- `lib/webview/renderer.js`：模板渲染。
- `lib/webview/client.js`：浏览器端事件。
- `lib/webview/styles.js`：Webview 样式。
- `lib/sidebar/`：历史、导航、页面缓存和请求取消。
- `PAGE_SOURCES`：页面来源注册表。

## 验证与发布

```powershell
npm run check
npm run package:vsix
```

- `npm run check` 包含语法检查、ESLint、领域测试和 Prettier 检查。
- 发布市场前核对 `package.json` 中的版本、扩展 ID、命令 ID 和仓库 URL。
- GitHub、密钥和发布凭据不写入仓库。
- 只有用户明确要求时才发布或推送。
