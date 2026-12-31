# 小小小说 VS Code 插件开发规范

开始开发前读取：

1. [通用 Agent 规则](https://github.com/yao-Hub/codex-standards/blob/main/AGENTS.md)
2. [编码原则](https://github.com/yao-Hub/codex-standards/blob/main/docs/CODING_PRINCIPLES.md)
3. [前端原则](https://github.com/yao-Hub/codex-standards/blob/main/docs/FRONTEND_PRINCIPLES.md)
4. [提交与发布原则](https://github.com/yao-Hub/codex-standards/blob/main/docs/DELIVERY_PRINCIPLES.md)
5. [插件项目上下文](https://github.com/yao-Hub/xiaoxiaoshuo-extension/blob/main/docs/PROJECT_CONTEXT.md)

本文件只记录 VS Code 插件专属规范；与通用原则冲突时以本文件为准。

## 项目范围

- 仓库：[yao-Hub/xiaoxiaoshuo-extension](https://github.com/yao-Hub/xiaoxiaoshuo-extension)
- 技术栈：VS Code Extension、Webview、JavaScript
- 插件市场名称保留“小小小说”，扩展 ID、命令 ID 和本地存储键不得擅自修改。
- 仓库历史 URL 可能指向 `yao-Hub/xiaoxiaoshuo`，当前远端为 `yao-Hub/xiaoxiaoshuo-extension`。

## 模块结构

```text
src/extension.js          扩展激活和命令入口
lib/webview/renderer.js   页面模板渲染
lib/webview/client.js     浏览器端事件和状态
lib/webview/styles.js     Webview 样式
lib/sidebar/              历史、导航、页面缓存和请求取消
```

- 页面来源通过 `PAGE_SOURCES` 注册表扩展，不在多个文件重复分支。
- 网络请求统一走现有 side bar 请求层，支持取消和超时。
- 渲染器只负责模板，浏览器端事件和样式保持拆分。
- 本地小说存储、历史与服务端打点通过明确服务边界调用。

## 产品与安全约束

- 支持书名搜索、网址访问、章节目录和正文阅读。
- 插件用户的目录正文权限固定永久有效，插件端不提供目录正文权限设置；听书仍由服务端单独校验。
- 阅读页提供上一章、下一章、目录、返回、前进和刷新。
- 搜索较慢来源显示“正在搜索”，先到先展示；返回时取消请求。
- 支持搜索历史、阅读历史和本地 TXT 上传；本地小说自动识别编码并拆分章节。
- 账号数据同步见 `docs/HISTORY_SYNC.md`：历史与上传文件始终把本机、云端数据一起展示，用户主动同步且两边一致后才合并为单条；不提供仅本机/仅云端模式。
- 本地导入成功上报 `local_upload`，后台插件用户详情展示上传历史。
- 来源名称使用网站名称；需要隐藏的来源只显示“站点1、站点2”等名称。
- README 不提成人站点名称，代码不写明确敏感来源注释。
- 不提交 VSIX、打包产物、日志和密钥。

## 产品需求文档

详细产品需求统一维护在 `docs/`，本文件不重复记录需求条目：

| 需求                             | 文档                    |
| -------------------------------- | ----------------------- |
| 听书                             | `docs/AUDIOBOOK.md`     |
| 插件账号登录、设备关系与时长归属 | `docs/ACCOUNT_LOGIN.md` |
| 历史与上传文件同步               | `docs/HISTORY_SYNC.md`  |

- 修改对应功能前必须先读取关联需求文档。
- 需求变化先更新需求文档，再修改代码和测试。

## 验证命令

```powershell
npm run check
npm run package:vsix
```

- `npm run check` 包含语法检查、ESLint、领域测试和格式检查。
- 修改 Webview 交互时验证页面缓存、请求取消和历史跳转。
- 只有用户明确要求时才发布插件市场或推送 GitHub。
