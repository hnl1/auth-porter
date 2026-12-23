# Auth Porter

A minimal Chrome (Manifest V3) extension for moving `localStorage` auth state across tabs, profiles, browsers, and desktop clients.

极简 Chrome 扩展：跨窗口、跨浏览器与跨 Electron 客户端搬运 `localStorage` 登录态，避免单点登录互踢。

## 功能

- **多登录态管理**：提取当前页登录态暂存到插件列表，支持自定义备注与多账号切换。
- **本地清除**：一键清除当前页 `localStorage` 并刷新，不触发服务端登出，不影响其它端。
- **跨端同步**：支持在插件列表、系统剪贴板与控制台命令之间互相流转，适配 Chrome / Edge / 无痕窗口及 Electron 客户端。
- **按域名独立配置**：可按 `origin` 单独配置 `localStorage` keys、跳转 Hash 和展示名字段路径，持久化存于本地 `chrome.storage.local`。
- **JWT 有效期提示**：离线解析 JWT `exp` 并展示剩余有效期，零网络请求。

## 安装（本地加载）

1. 打开 `chrome://extensions/`，开启右上角 **开发者模式**。
2. 点击 **加载未打包的扩展程序**，选择本仓库下的 `extension/` 目录。
3. 如需在无痕窗口使用，在扩展详情中开启 **在无痕模式下启用**。

## 用法

- **浏览器 → 浏览器**：在已登录页点 **提取当前页**；到目标页直接点列表中对应条目的 **应用**（跨浏览器/Profile 时先点 **复制登录态**，另一侧在剪贴板区点 **应用** 或 **仅保存**）。
- **浏览器 → 客户端**：对已保存记录点 **复制应用命令**，在客户端 DevTools Console（macOS `Cmd+Option+I` / Windows `Ctrl+Shift+I`）粘贴回车。
- **客户端 → 浏览器 / 另一客户端**：在插件 **复制控制台命令** 中选择 **提取登录态**（供插件保存/应用）或 **提取为应用命令**（直接粘贴到另一控制台执行），粘贴到客户端 Console 回车即可。

## 权限说明

仅申请 `activeTab`、`scripting`、`storage`、`clipboardRead`、`clipboardWrite`，无后台常驻脚本，无网络请求。
