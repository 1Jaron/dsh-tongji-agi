# dsh-tongji-agi · 同济 AGI 模型同步与用量面板

在 DeepSeek Harness（DSH）中使用[同济大学人工智能服务平台](https://agi.tongji.edu.cn/)。两项功能可独立使用。

- 保存 **API Key** 后，插件自动发现套餐新增的对话模型，加入「同济 AGI」模型选择器。
- 登录 **统一身份认证（SSO）** 后，可在设置页查看余额、积分重置和用量趋势，按需在侧边栏显示摘要。

## 安装与启用

打开 **设置 → 插件 → 添加插件**，选择一种安装方式，启用后重启 DSH。

| 来源 | 填写内容 |
| --- | --- |
| 本地开发版 | 项目根目录或本地 `.tgz` 安装包的绝对路径 |
| npm 已发布版 | `dsh-tongji-agi`，选择 npm 官方源 |
| GitHub | `github:1Jaron/dsh-tongji-agi` 或 `https://github.com/1Jaron/dsh-tongji-agi` |

体验尚未发布的改动时，选择本地开发版。GitHub 安装需要本机已安装 Git，DSH 自带的 pnpm 可直接使用。插件管理器用 `git ls-remote -- <repo> HEAD` 检查连接，若提示「无法访问 GitHub」，请检查 Git 网络设置或改用本地安装。npm 镜像只适用于包名安装。

安装后，DSH 会通过 profile 的 `dsh.profile.bundles` 加载本包 `package.json` 中声明的 `./cordis.patch.yml`。如果包位于 monorepo 子目录，可用 `github:<user>/<repo>#path:dsh-tongji-agi`。

### 本地开发链接

手动挂载 `link:` 时，将以下配置合并到 `$DSH_HOME/profiles/<name>/package.json`。

```json
{
  "dependencies": {
    "dsh-tongji-agi": "link:C:/path/to/dsh-tongji-agi"
  },
  "dsh": {
    "profile": {
      "bundles": ["dsh-tongji-agi"]
    }
  }
}
```

`link:` 直接使用源码，不经过 `package.json` 的 `files` 筛选。宿主侧代码改动需重启 DSH，`lib/client.js` 支持热载。

## 密钥与自动同步

1. 在[同济平台的 API Key 页面](https://agi.tongji.edu.cn/system/my-apikey?kind=plan)创建或复制套餐密钥。
2. 打开 **设置 → 模型 → 同济 AGI → 编辑**，填入「API 密钥」并保存。
3. 在 **设置 → 同济AGI → 模型同步** 查看最近一次同步结果，展开「套餐对话模型」查看清单和新增项。点「立即同步」可随时检查。同步成功后，在会话的模型选择器中直接选用新模型。

### 如何自动添加模型

插件启动、宿主更新密钥时会自动检查。DSH 运行期间每 6 小时检查一次，无需打开设置页。SSO 登录成功后也会检查，最近 1 分钟已检查过则跳过。模型目录查询只使用宿主保存的 `TONGJI_API_KEY`，不会为了同步触发短信验证。

- 同步时只请求 `GET https://agi.tongji.edu.cn/v1/models`，不会发起推理。插件按原始 ID 去重，并过滤已禁用模型及可识别的向量、重排、语音或图像生成等非对话模型。
- 插件通过 DSH 的 `settings` 服务向当前 profile 的 `llm-pi-ai.providers.tongji.models` 追加新条目，随后从 `llm.listModels('tongji')` 确认生效。新增项重启后保留。现有模型的顺序、别名、参数和其他服务商配置不变。
- 套餐未返回的旧模型不会自动删除，因此选择器可能比套餐清单多。密钥失效、网络受限或目录为空时，插件保留已登记的模型，并在同步面板提示原因。

**模型设置中找不到「同济 AGI」时**，当前 profile 可能覆盖了插件自带的 `tongji` 路由。点「立即同步」可以恢复这条路由。即使还没有密钥，也能先恢复入口，再按上面的步骤保存密钥。后台不会自动恢复被移除的路由。同名路由若使用不同端点、协议或密钥引用，插件会保留原配置并提示同步失败。

### 其他密钥配置方式

`cordis.patch.yml` 中的 `apiKeyEnv: TONGJI_API_KEY` 只保存引用名。宿主按托管凭据库、进程环境变量、`.env` 的顺序查找密钥。也可通过以下任一方式提供密钥。

```yaml
# $DSH_HOME/.credentials.yaml
TONGJI_API_KEY: sk-...
```

```powershell
$env:TONGJI_API_KEY = 'sk-...'
```

未配置密钥时，同步面板提示配置 API Key，模型选择器可能不列出该路由的模型。若直接请求，宿主会报 `MISSING_CREDENTIAL`。

---

## 端点与协议

| 协议 | 端点 | baseURL | 状态 |
| --- | --- | --- | --- |
| OpenAI Chat Completions | `POST /v1/chat/completions` | `https://agi.tongji.edu.cn/v1` | **默认启用**，route 名 `tongji` |
| OpenAI Responses | `POST /v1/responses` | `https://agi.tongji.edu.cn/v1` | 在 patch 里注释，按需启用 |
| Anthropic Compatible | `POST /anthropic/v1/messages` | `https://agi.tongji.edu.cn/anthropic` | 在 patch 里注释，按需启用 |

三种端点共用同一把 Key。后两种协议可在 `cordis.patch.yml` 取消相应注释启用。由于 patch 会整行替换 `config`，多个 provider 应写在同一份 `providers` 映射里。自动同步只更新默认的 `tongji` 路由。

---

## 模型预设

1.2.0 按同济平台「文本生成」页面提供 [11 款预设](./cordis.patch.yml)。与 1.1.1 相比，补充了 `Qwen4-35B-A3B`（1M 上下文，文本及图像输入）和 `Qwen3.8-Max`（256K 上下文，文本输入）。个人套餐实际返回的清单见「模型同步」。

已有自定义配置升级时，插件仅补入套餐返回且本地缺少的模型，保留旧项的上下文和输入设置。新条目优先采用匹配的插件预设。平台今后上新的模型无需手改 YAML，插件会读取目录中的上下文、最大输出和输入类型。缺少这些信息时，采用同济路由默认值（初始为 65,536 上下文、8,192 输出容量和文本输入）。

模型 ID 区分大小写与连字符。若遇到 `Invalid model`，请核对当前套餐清单中的完整 ID。旧版实测 `DeepSeek-V4.1-Flash` 的推理内容在 `message.reasoning` 中，`Qwen3.8-Flash-Next` 和 `Qwen3.8-27B` 使用 `reasoning_content`。

---

## 网络与常见错误

| 现象 | 排查方法 |
| --- | --- |
| `MISSING_CREDENTIAL` | 在 DSH 中配置 `TONGJI_API_KEY` |
| `401` 或 `403 API密钥不存在` | 检查密钥是否输错、过期或已撤销 |
| `403 当前网络环境不支持` | 切换到平台允许的网段，如学校 VPN 或有线网络，再点「立即同步」 |
| 无法更新模型选择器 | 确认使用默认同济路由，且 DSH 支持并允许写入当前 profile 的模型设置 |

平台按来源 IP 网段判断权限。即使连上校园 Wi-Fi，运营商 CGNAT 出口也可能不在套餐允许的网段内。持续报错时，请联系平台管理员核实网络权限。

---

## 余额、重置时间与用量

在 **设置 → 同济AGI → 账号设置** 登录。面板使用 SSO 取得的 JWT 调用以下接口。

| 用途 | 请求 |
| --- | --- |
| 余额 | `GET /api/v1/billing/overview` |
| 当前套餐 | `GET /api/v1/my-coding-plans?page=1&page_size=100` |
| 套餐重置时间 | `GET /api/v1/my-coding-plans/{id}/usage` |
| 用量统计 | `GET /api/v1/my-usage/stats?kind=plan&range=7d` |
| 用量历史 | `GET /api/v1/my-usage/history?months=12` |

余额读 `total_available`（点数模式）或 `wallet_balance`（订阅模式），面板按 `mode` 自动切换单位。401 时会清 token、重登一次再重试。

点数模式下，插件和平台「我的套餐」一样选择最近生效且未过期的套餐，用 `next_reset_at` 显示下次重置时间（北京时间）。`points_reset_cycle` 为 `week` 时标注「每 7 天」，为 `month` 时标注「每月」。套餐查询在后台独立刷新，平台暂未返回有效时间时会显示提示。

`range` 依次尝试 `1d` / `7d` / `30d`，后续优先使用上次成功的区间。点击余额卡的「刷新余额」会等待余额查询结束，用量在后台刷新。「刷新统计」在现有令牌下独立查询用量，首次还没有令牌时会先刷新余额。用量查询失败时保留上次数据并显示最后成功更新时间。

用量概览显示平台统计区间、调用次数、Token 和消耗点数。每日趋势支持查看近 7、14、30 个北京时间自然日，可点选柱子查看当天明细，也可展开日期表。模型表按 Token 总量降序展示名称、总 Token 和占比，点模型名称展开输入、缓存、输出明细。余额卡和侧边栏的今日用量按北京时间读取平台当天的记录。

---

## 登录（SSO + 短信二次认证）

账号密码保存在宿主凭据库的 `dsh-tongji-agi/account` 记录（`kind: 'grant'`）。插件可用它重新登录。若学校要求二次认证，仍需在面板输入验证码。

1. 向 `https://agi.tongji.edu.cn/api/v1/auth/sso/discover?domain=tongji` 获取登录地址并跟随跳转。
2. 读取登录表单的 `action`、`authnLcKey` 和脚本设置的 `spAuthChainCode`。先提交 `ActionAuthChain`，再提交 `AuthnEngine`。
3. 成功后从 `/sso/callback` 获取 JWT，仅用于余额、套餐与用量查询。

SSO 仅访问 `iam.tongji.edu.cn` 和 `agi.tongji.edu.cn` 的 HTTPS 地址，密码只提交给 IAM，两站的会话 Cookie 分开保存。清除或更换账号会取消旧账号的查询，并清空面板里的旧账号数据。

### 短信二次认证

触发 IAM 增强认证时，插件进入 `challenge` 状态并暂停余额轮询，避免重复发送短信。模型目录查询独立运行。

- `submitCode(code)` 接受 1–6 位数字。输错后可在当前会话继续尝试，170 秒后需重新登录。
- `resendCode()` 可重发验证码，IAM 侧有 180 秒冷却。

---

## 侧边栏摘要

注册在 `sidebar.footer.action` 槽位（id `tongji-balance-rail`，`order: -10`），位于左侧工作区列表下方。在 **设置 → 同济AGI → 侧边栏显示** 点击图标卡片，可切换积分余额、积分重置、今日 Token、今日调用、模型占比和刷新时间。下方预览与实际侧边栏同步，全部关闭时显示积分余额。

显示偏好保存在浏览器 `localStorage` 的 `dsh-tongji-agi:rail-fields`。换浏览器或清缓存会回到默认值（只显示积分），不会影响 DSH 中已同步的模型。

---

## 开发与验证

| 文件 | 作用 |
| --- | --- |
| `index.js` | 宿主侧 `TongjiBalance` 服务、SSO、余额、积分重置时间和用量拉取 |
| `lib/models.js` | 模型目录过滤、定时检查、增量注册与生效校验 |
| `lib/typert.host.js` | host 侧远程方法声明（`TYPERT`） |
| `lib/client.js` | 设置分区、侧边栏、运行时文案与样式 |
| `cordis.patch.yml` | 模型路由预设与宿主服务 `tongji-balance` |
| `locale/{zh,en}.json` | 插件管理器展示用的元数据 |
| `icon.svg` | 插件图标 |
| `LICENSE` | MIT |
| `.gitattributes` | 强制 LF，避免 Windows 检出时 CRLF 污染 YAML / JS |

远程方法的宿主声明统一维护在 `lib/typert.host.js` 的 `TYPERT.invocations`，`index.js` 由此生成方法表。修改接口时同步更新 `lib/client.js` 的 `CONTRIBUTION.descriptors`。其中 `checkModelConnection(false)` 读取最近结果，`checkModelConnection(true)` 触发手动同步。

在项目根目录运行 `npm test` 执行本地测试，`npm pack --dry-run` 核对打包清单。无需单独编译。更新发布包前请检查以下事项。

- Node.js 版本需符合 [package.json](./package.json) 中的 `engines`。保留 `exports` 中的六个入口，特别是远程方法需要的 `./typert` 和插件管理器需要的 `./package.json`。客户端平台为 `web`。
- 宿主侧使用 Node 内置模块和 `ctx.provide('tongjiBalance', this)`，客户端从宿主获取 React。新运行时文件需被 `files` 收录。若增加第三方模块，须在 `dependencies` 声明。
- `locale/{zh,en}.json` 用于插件列表。`lib/client.js` 的 `DICTIONARIES` 维护中英文界面文案，设置面板样式集中在 `PANEL_CSS`，侧边栏和动态属性使用内联样式。
- 插件使用 `directAgent()` 直连平台，单次请求超时 15 秒。余额每 30 秒轮询，`snapshot()` 缓存 8 秒。轮询定时器使用 `unref()`，卸载时由 `ctx.effect` 清理。
