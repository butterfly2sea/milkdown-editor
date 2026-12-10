# 手机与平板上的网页版设计

本文记录网页版（PWA）的目标、架构与关键取舍。网页版供 iPhone、iPad 上查阅 WebDAV 知识库使用；桌面版行为不变。工作区本身的架构见[知识库工作区设计](2026-12-07-knowledge-workspace-design.md)。

## 目录

- [现状与目标](#现状与目标)
- [平台适配层](#平台适配层)
- [同源部署与认证](#同源部署与认证)
- [远程图片与视频](#远程图片与视频)
- [默认只读](#默认只读)
- [触屏交互](#触屏交互)
- [PWA 与离线](#pwa-与离线)
- [验收](#验收)

## 现状与目标

`vite build` 能产出网页，但运行时离不开 Tauri：WebDAV 请求走 `plugin-http`（顺带绕开了浏览器跨域），密码存在 Rust 侧的凭据文件，离线索引缓存写在应用数据目录，远程图片经 `mdav://` 协议转发。放进手机浏览器，工作区打不开。“Ctrl+点击跟随链接”“悬停出块手柄”也都是桌面交互。

Storage 接口已经把存储后端隔开，因此网页版**只用 WebDAV 后端**，平台相关的部分收进一层适配，其余代码（索引、搜索、反链、筛选、链接改写）原样复用。手机上以“读”为主。

## 平台适配层

`src/platform/` 提供运行时相关的能力，启动时按 `'__TAURI_INTERNALS__' in window` 选择实现：

| 接口 | 桌面（Tauri） | 浏览器 |
| - | - | - |
| `http` | `plugin-http` 的 `fetch` | 浏览器 `fetch` |
| `secrets` | Rust 侧凭据文件（`credential_get` / `credential_set`） | `sessionStorage`，关闭标签页即失效 |
| `appData` | 应用数据目录下的文本文件 | IndexedDB |
| `localFiles` | `true` | `false` |

本地文件读写与系统对话框只在桌面端存在，网页版不提供：`localFiles` 为 `false` 时，打开文件、打开文件夹、另存为、导出到文件等入口隐藏，网页版只能打开远程工作区。`src/storage/local-fs.ts`、`src/file/fs.ts` 等纯桌面模块保持原样，不为浏览器再包一层。

## 同源部署与认证

网页版静态文件挂在 WebDAV 服务同域下，由反向代理按路径分流，`fetch` 访问 WebDAV 天然同源，不必给 WebDAV 服务开 CORS：

```
https://webdav.example.com/app/   → 网页版静态文件（npm run build:web 的产物 dist-web/）
https://webdav.example.com/kb/    → WebDAV 服务
```

traefik 示例（两个路由共用一个域名，按路径前缀分流）：

```yaml
http:
  routers:
    md-app:
      rule: Host(`webdav.example.com`) && PathPrefix(`/app/`)
      service: md-app-static
    webdav:
      rule: Host(`webdav.example.com`) && PathPrefix(`/kb/`)
      service: webdav
```

- 服务器地址默认为当前页面同源的 `/kb`，构建时可用环境变量 `VITE_WEB_DAV_URL` 改写。
- 认证沿用 WebDAV 的 Basic Auth：首次打开时应用内弹出登录框输入用户名与密码；用户名记在 `localStorage`，密码只放 `sessionStorage`。
- 开发时 `npm run dev` 可通过 `VITE_DEV_DAV_TARGET` 把 `/kb` 代理到任意 WebDAV 服务，模拟同源部署。
- 已知限制：服务器对错误密码返回带 `WWW-Authenticate: Basic` 的 401 时，部分浏览器会在应用的登录框之外再弹出自己的登录框。应用自身的请求都显式携带认证头，取消浏览器的登录框不影响使用。
- PROPFIND 的 `href` 可能是带后端主机名的完整 URL（反向代理后面常见），解析时只取其路径部分。

## 远程图片与视频

`<img>`、`<video>` 发请求时带不上认证头。桌面端由 `mdav://` 协议转发；网页版由 service worker 处理：拦截同源 WebDAV 路径下的 GET 请求，补上 `Authorization` 头后再发出，`Range` 请求原样透传。

service worker 不保存密码。它需要认证头时，通过 `MessageChannel` 向受控页面索要，页面用本次会话的密码作答。service worker 空闲被回收后再启动也不丢凭据，页面关闭后凭据随之失效。

页面等 service worker 接管后（最多 3 秒）才打开工作区，否则第一批图片会不带认证地发出，可能触发浏览器原生登录框。

## 默认只读

网页版打开工作区后默认只读，点状态栏的“编辑”才可写，避免手机上误触改动：

- WebDAV 存储外面包一层写入闸门（`src/storage/write-gate.ts`），未解锁时 `readOnly` 为真，`write` / `delete` / `move` / `mkdir` 一律抛 `ReadOnlyStorageError`。所见即所得编辑器、frontmatter 卡片、源码模式、文件树右键菜单与拖拽移动都按 `readOnly` 收起，闸门保证即使有遗漏也不会写回服务器。闸门状态在断线重连后保留。
- 解锁后行为与桌面相同：保存带 `If-Match`，冲突走差异合并。点“完成”时若有未保存修改，先保存再上锁；保存失败则保持可编辑。
- 桌面版不加闸门。

## 触屏交互

- **轻点链接直接跟随**：编辑器只读时，或点击来自触屏（`pointerType` 为 `touch`）时，不需要按 Ctrl 即可跟随；可编辑状态下用鼠标仍需 Ctrl/⌘，否则无法把光标放进链接文字。只读编辑器不是 contenteditable，浏览器会按 href 直接导航，因此编辑器内链接的点击默认行为一律拦下。
- **返回手势**：网页版把文档跳转同步进浏览器历史（每次新跳转 `pushState`，`popstate` 时按方向执行后退或前进），iOS 边缘右滑、安卓返回键在文档间后退而不离开应用。标题栏按钮、快捷键、鼠标侧键、侧栏导航都经由浏览器历史，两边始终是同一条栈。
- **块手柄改长按**：粗指针设备（`pointer: coarse`）上块手柄默认隐藏；在可编辑的文档里长按某一块约 500 毫秒才显示该块的手柄，轻点其他位置收起。窄屏上正文没有左侧留白，手柄浮在块的左上方。
- **侧栏改抽屉**：窄屏（宽度不超过 768px）上，左侧页签收成覆盖在正文上的抽屉，点遮罩或打开文档后自动收起；标题栏左侧提供打开抽屉的按钮。标题栏与状态栏让出刘海与底部手势条的安全区域。

## PWA 与离线

- `public/manifest.webmanifest` 与图标，支持“添加到主屏幕”，以独立窗口（`standalone`）打开。
- `public/sw.js` 缓存应用外壳：页面导航网络优先、失败时回退到缓存的 `index.html`；带哈希的静态资源缓存优先。WebDAV 请求一律不进 service worker 的缓存。
- 首次访问时 service worker 尚未接管页面，已经加载的脚本和样式不经过它。页面在它接管后把已加载资源的列表（`performance` 资源条目）发过去补缓存，首次访问之后即可离线启动。
- 文档内容的离线副本复用工作区已有的索引缓存（Markdown 文本 + 索引），网页版存在 IndexedDB。离线或连不上服务器时以 CachedStorage 只读打开；离线且本次会话没有密码时直接用缓存打开，不弹登录框。

## 验收

- iPhone Safari 打开 `/app/`，登录后看到 `kb/` 工作区。
- 轻点文档里的相对链接能跳转，能返回。
- 反链、按 frontmatter 筛选可用。
- 飞行模式下还能打开上次看过的页面。
- 不点“编辑”时，任何操作都不会写回服务器。
