# 删除会话 · dsh-session-delete

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的会话右键菜单（或会话行的「…」菜单）加入 **删除会话…**：确认后永久删除该会话在 DSH 里保存的记录，并自动处理仍在当前 DSH 进程里打开着的会话。

A right-click **Delete session…** action for DeepSeek Harness with a confirmation dialog, permanent deletion through DSH's own registry API, and automatic release of sessions still held open in the current DSH process.

## 用法

1. 在侧栏任意会话（包括已归档会话）上右键，或点会话行的「…」。
2. 选择 **删除会话…**。
3. 在确认框里点 **永久删除**。

## 行为

- 调用 DSH 内置的 `workspaceRegistry.deleteSession()`：先停止该会话里的运行工作、释放 Agent，再删除会话的本地存储日志和它派生的子代理 / 侧会话，并清理工作区成员、归档与置顶记录。
- 如果 DSH 报告该会话仍被占用，插件会先释放它捕获到的、仅属于该会话及其派生的仍在运行的 Agent 句柄，然后重试删除。
- 不可恢复；删除前会再次确认。
- 正在查看的会话需先切换到其他会话后再删。
- 仅本机 DSH 所有者（owner）可用；通过远程登录的非所有者会被拒绝（HTTP 403）。
- 不是“归档”：归档只是隐藏会话，删除会移除本地记录。
- 不会删除：会话下载或生成的文件、附件对象本身、已上传到 DeepSeek 的会话日志。搜索索引、`dsh-context` 等第三方派生缓存可能在下一次搜索或重启时才会清理完。
- 首次安装或更新本插件之前就已经打开、驻留在当前 DSH 进程里的会话不会被捕获。删除这类会话时若提示“仍被 DSH 占用”，**完全退出并重新打开 DSH 后再删**即可（重启后直接删除，不要先点开该会话）。重启后打开的会话会被自动捕获并在删除时释放。若确实有另一个 DSH 进程占用同一会话，仍需先关闭那个进程。

## 安装

本插件是 DSH 的 profile bundle（`package.json` 中声明 `dsh.bundle.patch` 与 `dsh.client`），需要提供 `workspaceRegistry.deleteSession` 的 DSH 版本；本机 0.4.0-rc.1 已验证可用，需要桌面 / Web profile。

把仓库放到一个固定目录（插件管理器以链接方式安装，**不要放在会被清理的临时目录**）。在 DSH 里让 agent 执行：

```text
plugin_manager install_bundle /绝对路径/dsh-session-delete
```

或在 DSH 的插件页面安装本地目录。安装后重新加载插件；浏览器端代码如果没立刻出现，刷新页面或重启 DSH。首次删除“已经被当前 DSH 打开过”的会话前，请按上文先重启 DSH 一次。

GitHub Releases 会附带 `npm pack` 生成的 `joythatway-dsh-session-delete-<版本>.tgz`（解压后示意目录即可安装），也方便离线存档。

## 兼容性

- 需要 `workspaceRegistry.deleteSession`（本机 0.4.0-rc.1 已验证可用）。
- 仅依赖 DSH 随附服务，不需要额外 npm 依赖。
- 使用的扩展点：Host 的 `webServer.register()`、`workspaceRegistry.deleteSession()`；Client 的 `contextMenus.register()`、`slots.register()` 与 `shell.overlay`。

## 开发

```sh
npm test
```

测试不依赖第三方包：`test/host.test.mjs` 覆盖 Host 路由的参数校验、owner 门禁、Agent 句柄释放/重试和错误返回；`test/client.test.mjs` 用 React 桩驱动 Client 插件，覆盖菜单项、确认框、当前会话保护、成功请求和列表刷新。Node 22+。

## 文件

- `index.js` — Host：注册仅 owner 可用的 `POST /session-delete/delete` 路由，调用 `workspaceRegistry.deleteSession()`；并捕获/释放阻塞删除的同进程 Agent 句柄。
- `client.js` — Client：注册会话右键菜单项与 `shell.overlay` 确认框。
- `cordis.patch.yml` — 插入 Host 插件行 `session-delete`。
- `locale/`、`icon.svg` — 插件页的标题、说明与图标。
- `test/` — 无第三方依赖的回归测试。

## 许可

[MIT](LICENSE)
