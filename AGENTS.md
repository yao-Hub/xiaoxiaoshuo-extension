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
- 阅读页提供上一章、下一章、目录、返回、前进和刷新。
- 搜索较慢来源显示“正在搜索”，先到先展示；返回时取消请求。
- 支持搜索历史、阅读历史和本地 TXT 上传；本地小说自动识别编码并拆分章节。
- 本地导入成功上报 `local_upload`，后台插件用户详情展示上传历史。
- 来源名称使用网站名称；需要隐藏的来源只显示“站点1、站点2”等名称。
- README 不提成人站点名称，代码不写明确敏感来源注释。
- 不提交 VSIX、打包产物、日志和密钥。

## 听书需求

第一阶段只实现在线章节听书，本地 TXT 听书放到第二阶段。

- 在线阅读页可从当前正文位置开始播放，支持播放、暂停、继续、语速、音色、播放进度和自动续播。
- 当前文本片段播放结束后自动继续下一音频段和下一份文本片段；章节结束后自动进入下一章。
- 听书复用服务端 `/api/tts/chapter/synthesize` 和 `/api/tts/voices`，不得在插件保存 TTS 密钥或直接调用语音服务商。
- 听书权限由服务端强制校验。插件不得自行推断或绕过权限；无权限、合成失败、音频地址过期和网络中断都要显示明确状态，且不能影响正文阅读。
- 播放器必须位于不受页面正文刷新影响的持久 Webview 层。切换页面时不得销毁正在播放的音频；切换书籍或主动停止时，必须取消旧请求并释放旧播放器。
- 使用 Webview 的 `HTMLAudioElement` 播放服务端 MP3 分段。CSP 仅放开实际音频域名，不得放开任意媒体来源。
- 同一时刻只保留当前播放器；按现有听书规范只预下载下一音频段和下一份文本计划，不预取整章全部音频。
- 播放器隐藏后依赖 `retainContextWhenHidden` 保持；必须真实验证切换侧栏、编辑器获得焦点和窗口最小化后的播放行为，不能只依据代码推断。
- 听书开始、失败和有效播放时长分别使用 `audiobook_start`、`audiobook_error`、`audiobook_session` 打点，禁止用 `app_session` 代替。
- 修改播放器、CSP 或 Webview 生命周期后，至少验证权限拒绝、切换章节、隐藏后继续播放、连续分段、自动下一章、音色和语速切换、音频地址过期及网络中断。

## 验证命令

```powershell
npm run check
npm run package:vsix
```

- `npm run check` 包含语法检查、ESLint、领域测试和格式检查。
- 修改 Webview 交互时验证页面缓存、请求取消和历史跳转。
- 只有用户明确要求时才发布插件市场或推送 GitHub。
