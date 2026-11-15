# 三个社区模块修复计划与排期

基线：2026-11-05（周四），`main @ 58d3e01`。  
范围：`modules/beg-for-money`、`modules/impression-card`、`modules/price-watch`。  
方式：**串行**，一个模块一个 PR，CI 通过并合并后再开下一个，避免 `modules/README.md` 目录冲突。  
计划工期：**6 个工作日（11-05 ~ 11-12）**，约 **18~21 人时**；代码修复已于 **11-05 当天完成**，剩余 PR 合并、发布和市场验收按下面排期推进。

---

## 0. 先决决策（11-05 上午，0.5h）

| 编号 | 决策 | 结论 | 影响 |
|---|---|---|---|
| D1 | 三个模块的 `author` | **cdcp998** | 市场展示、PR 归属 |
| D2 | 分类 | **beg-for-money / impression-card = `social`；price-watch = `tool`** | 影响目录位置；面板 `group` 不变 |
| D3 | `panel.js` 的 `new Function` 注释 | **改注释措辞，不声明 `dynamic-code`** | 避免能力声明与行为不一致 |
| D4 | `impression-card` 的 sharp 安装器 | **方案 A：删除运行时安装** | 11-06~11-10 按 11h 排 |
| D5 | 目录布局是否本次整理 | **是（`lib/` + `test/`）** | 消除根目录 warning，符合教程 |
| D6 | GitHub 独立仓库归属 | **个人账号 cdcp998** | 仍需 `repo` 权限 token 才能建仓推送 |

**D4 如果选方案 B（保留安装器）**：需维护者书面同意例外，工期 +4h，且 `capabilities` 必须加 `process`、README 网络声明要改。本计划按方案 A 排期。

## 执行进度

| 模块 | 状态 | 完成时间 | 备注 |
|---|---|---|---|
| beg-for-money | **已修复，待提交 PR** | 11-05 14:05 | 测试 76 全过；check/pack 通过；manifest、锁、lib/test 布局、README、catalog 已完成 |
| impression-card | **已修复，待提交 PR** | 11-05 14:12 | 方案 A 已落地：删除运行时 sharp 安装；测试 100 全过；check/pack 通过；包内无临时文件 |
| price-watch | **已修复，待提交 PR** | 11-05 14:14 | 测试 30 全过；check/pack 通过；manifest、锁、lib/test 布局、README、catalog 已完成 |

**本轮实际结果（11-05）**

- 三个模块的 `module.json` 都已补上，`author` 统一为 `cdcp998`；`price-watch` 为 `tool`，另外两个为 `social`。
- 三个模块都生成了 `package-lock.json`，`npm ci --ignore-scripts` 全部通过。
- 三个模块都整理成 `lib/` + `test/`，根目录只剩入口、面板、manifest、说明和许可证；`scripts/` 已删除。
- `impression-card` 删除了 `sharp-install.mjs`、`scripts/install-sharp.mjs`、`/sharp/install` 路由和面板按钮；只保留 DSH 自带 sharp 的只读探测，缺失时降级文字卡。
- 三个模块的 `check` 均为 `✓`，没有新增 warning；`pack` 三个包都成功，包内无测试、脚本或临时文件。
- 三个模块的 `panel.js` 注释已去掉 `new Function` 字样，不再触发 `dynamic-code` 误报。
- `price-watch` 和 `impression-card` 的 fetch 回退改为直调 `fetch(...)`，能力扫描能识别 `network`，不再有“声明了但没发现”的 warning。
- 三个 `module.json` 都加了 `homepage`；三个模块 README 和根 README 已补独立仓库互链。重新 `pack` 后包内容正常，`check` 仍全绿。
- GitHub 网页设备授权拿到的是 GitHub App 用户 token（`ghu_`，无安装、无 repo 权限，建仓返回 403），不可用；改用经典 PAT 后建仓成功。

## GitHub 独立仓库（11-05 完成）

| 模块 | 独立仓库 | 首次提交 | 状态 |
|---|---|---|---|
| beg-for-money | [cdcp998/beg-for-money](https://github.com/cdcp998/beg-for-money) | `6c9b874` | 公开，main 已推送 |
| impression-card | [cdcp998/impression-card](https://github.com/cdcp998/impression-card) | `8ad70c7` | 公开，main 已推送 |
| price-watch | [cdcp998/price-watch](https://github.com/cdcp998/price-watch) | `e8977e1` | 公开，main 已推送 |

- 三个仓库的 GitHub **Homepage** 都指向模块市场仓库：`https://github.com/aureth-labs/dsh-aurabot-qq-mods`。
- 三个 `module.json` 的 `homepage` 指向各自的独立仓库；三个 README 顶部互链“独立仓库 / 模块市场 / 另外两个模块”。
- 根 README 新增「独立模块仓库」表，链接三个仓库。
- 独立仓库定位为开发记录和 issue 镜像；模块发布仍以本仓库 `modules/<id>/` 为准，不使用 submodule。
- 三个仓库的网页、README、module.json 链接均已校验为 HTTP 200。

## 最终 PR（11-06 已合并，个人仓库）

| PR | 分支 | 内容 | 提交 |
|---|---|---|---|
| [#1](https://github.com/cdcp998/dsh-aurabot-qq-mods/pull/1) | `ci/all-modules` | 三个模块合并 + 安装验证 + 分支 CI | `596d222` |

- 上游旧 PR #42 / #43 / #44 已关闭，不再改动 `aureth-labs/dsh-aurabot-qq-mods`。
- 新 PR 只在 `cdcp998/dsh-aurabot-qq-mods`，base 为 fork 的 `main`。
- **PR #1 已合并**，合并提交 `12f6b93`。
- 合并后补了 `af4bffc`（`ci: CI 只在 main 分支触发`），`.github/workflows/ci.yml` 恢复为只在 push `main` 时触发。
- 最新 main CI：[run 42093463468](https://github.com/cdcp998/dsh-aurabot-qq-mods/actions/runs/42093463468)：**success**。
- 每个模块新增 `test/install.test.mjs`：按发布包文件列表复制到干净目录并做入口冒烟加载。
- 合并前 CI 结果：
  - [push run 42091318519](https://github.com/cdcp998/dsh-aurabot-qq-mods/actions/runs/42091318519)：success
  - [PR run 42091613117](https://github.com/cdcp998/dsh-aurabot-qq-mods/actions/runs/42091613117)：success
  - PR checks 2/2 success，`mergeable=true`、`mergeable_state=clean`
- 三个模块测试数：讨饭 77、印象卡片 101、价格监控 31；根测试 32；`check` 12 个模块通过；三个发布包打包成功。

## 上游 PR（11-06 已提交）

| PR | 分支 | 内容 | 提交 | 状态 |
|---|---|---|---|---|
| [#61](https://github.com/aureth-labs/dsh-aurabot-qq-mods/pull/61) | `upstream/all-modules` | 三个模块（52 个文件） | `0cd4a3d` | open / mergeable / action_required |

- 基于上游最新 `main`（`262c27e`），只包含 `modules/beg-for-money`、`modules/impression-card`、`modules/price-watch` 和 `modules/README.md` 目录更新。
- 没有改根 README、没有改 `.github/workflows`、没有改其他模块。
- 文件数 52，全部位于 `modules/`；合并检查 `mergeable=true`。
- 上游 CI 已创建 [run 42094823089](https://github.com/aureth-labs/dsh-aurabot-qq-mods/actions/runs/42094823089)，状态 `action_required`（fork PR 需要维护者批准 Actions 后才跑）。
- 同一份代码在个人仓库 CI 已全绿；上游批准后应能直接复用同一套 workflow。

> 安全提醒：本轮使用的 PAT 曾出现在聊天里，任务结束后应到 GitHub 设置里撤销并重新生成。

---

## 1. beg-for-money（11-05 周四，约 3h）

**目标**：从“未跟踪目录”变成可打包、可进市场的模块，且不引入运行时下载。

| 编号 | 工作 | 文件 | 估时 |
|---|---|---|---|
| B1 | 新增 `module.json` | `modules/beg-for-money/module.json` | 0.5h |
| B2 | 生成锁文件 | `package-lock.json`（`npm install --package-lock-only --ignore-scripts`） | 0.25h |
| B3 | 改面板注释，去掉 `new Function` 字样 | `panel.js` 第 2 行 | 0.1h |
| B4 | 整理布局：`detect.mjs`、`ledger.mjs` → `lib/`；4 个测试 → `test/`；删除 `scripts/install.mjs` | `index.mjs`、测试、`package.json` | 1h |
| B5 | README：安装路径改 `modules/beg-for-money`，补模块市场安装，删“根目录冒烟测试”不实描述 | `README.md` | 0.5h |
| B6 | 本地验收：模块测试、catalog、check、pack | — | 0.5h |
| B7 | 提交 PR #1，盯 CI，合并 | — | 0.5h |

**manifest 建议**

```json
{
  "id": "beg-for-money",
  "name": "讨饭",
  "version": "1.0.0",
  "category": "social",
  "author": "cdcp998",
  "license": "MIT",
  "api": 1,
  "minPluginVersion": "1.2.0",
  "requires": [],
  "capabilities": ["filesystem", "plugin-config", "plugin-internals"],
  "tags": ["讨饭", "记账", "打赏"]
}
```

**完成标准**

- `cd modules/beg-for-money && npm test`：76 个用例全过。
- `npm run check`：无 `✗`，无 `beg-for-money` 相关 warning。
- `npm run pack`：生成 `dist/beg-for-money-v1.0.0.zip`，包内无测试、无 `scripts/`。
- `modules/README.md` 已由 `npm run catalog` 重新生成。
- PR 单模块、目标 `main`，CI 全绿后合并；Release 生成 `beg-for-money-v1.0.0`。

**风险**：删除 `scripts/install.mjs` 会改变本地安装方式，README 必须同步改为“模块市场安装 + 本地开发跑 npm test”。

---

## 2. impression-card（11-06 ~ 11-10，约 11h）

工作量最大，拆成三个阶段，**不与其他模块并行**。

### 阶段 2A：基础合规（11-06 周五，约 2h）

| 编号 | 工作 | 文件 | 估时 |
|---|---|---|---|
| I1 | 新增 `module.json` + 锁文件 | 模块根 | 0.75h |
| I2 | 删除 `.tmp-inst-state.cjs`（含本机绝对路径、会被打进包） | 根目录 | 0.1h |
| I3 | 改 `panel.js` 注释 | `panel.js` 第 2 行 | 0.1h |
| I4 | 定稿 sharp 方案 A 的删除清单 | — | 0.5h |
| I5 | 建立分支、确认 `git status` 只有预期文件 | — | 0.25h |

### 阶段 2B：移除运行时 sharp 安装（11-06 下午 + 11-09 周一，约 6h）

| 编号 | 工作 | 文件 | 估时 |
|---|---|---|---|
| I6 | 删除面板“安装 sharp”按钮、`/sharp/install` 路由、`ensureSharp` 调用 | `index.mjs`、`panel.js` | 1.5h |
| I7 | 只保留“找 DSH 自带 sharp”的检测逻辑，删除 `child_process`、npm/pnpm 探测、下载执行 | `sharp-plan.mjs`、`sharp-install.mjs` | 2h |
| I8 | sharp 不可用时降级文字卡 + 面板明确提示，不假装成功 | `render.mjs`、`index.mjs`、`panel.js` | 1h |
| I9 | 删除 `scripts/install-sharp.mjs`、`scripts/install.mjs`，清理 `package.json` scripts | 根目录、`package.json` | 0.5h |
| I10 | 更新/删除 sharp 安装相关测试 | `sharp-install.test.mjs`、`sharp-plan.test.mjs` | 1h |

### 阶段 2C：布局、文档与验收（11-09 下午 + 11-10 周二，约 3h）

| 编号 | 工作 | 文件 | 估时 |
|---|---|---|---|
| I11 | `card/dimensions/identity/llm/render/store/sharp` → `lib/`；9 个测试 → `test/`；更新 import 与 test 脚本 | 全模块 | 2h |
| I12 | README：安装路径、sharp 章节、网络声明、安全边界 | `README.md` | 0.5h |
| I13 | 验收 + PR #2 + 合并 | — | 0.5h |

**manifest 建议**

```json
{
  "id": "impression-card",
  "name": "印象卡片",
  "version": "1.0.5",
  "category": "social",
  "author": "cdcp998",
  "license": "MIT",
  "api": 1,
  "minPluginVersion": "1.2.0",
  "requires": [],
  "capabilities": ["network", "filesystem", "plugin-config", "plugin-internals"],
  "tags": ["印象", "好感度", "卡片"]
}
```

**完成标准**

- 全仓库搜不到 `child_process` / `npm install` / `registry.npmmirror` 的运行时路径。
- `npm test`：原 115 个用例中与安装器相关的删改后仍全绿，新增“sharp 缺失 → 文字卡”用例。
- `npm run check`：无 `✗`；无“声明 network 但未发现”的 warning（头像请求应能被扫描或人工确认）。
- `npm run pack`：包内无 `.tmp-*`、无 `scripts/`、无测试；大小明显小于当前 436 KB（截图仍在）。
- README 不再声称“唯一的出站请求是头像”之外还有 npm 源；如果保留任何联网安装，必须如实写。

**风险**：如果 D4 选方案 B，I6~I10 改为“保留 + 声明 process + 文档例外”，多 4h，且 PR 审核有被拒风险。

---

## 3. price-watch（11-11 周三，约 4h）

| 编号 | 工作 | 文件 | 估时 |
|---|---|---|---|
| P1 | 新增 `module.json` + 锁文件 | 模块根 | 0.75h |
| P2 | 改 `panel.js` 注释 | `panel.js` 第 2 行 | 0.1h |
| P3 | 布局：`core.mjs` → `lib/`；4 个测试 → `test/`；删除 `scripts/install.mjs` | `index.mjs`、测试、`package.json` | 1.5h |
| P4 | README：安装路径、模块市场、网络与隐私说明校准 | `README.md` | 0.5h |
| P5 | 确认 `network` 声明与扫描 warning 的处理 | `module.json` | 0.25h |
| P6 | 验收 + PR #3 + 合并 | — | 0.75h |

**manifest 建议**

```json
{
  "id": "price-watch",
  "name": "价格监控",
  "version": "1.0.0",
  "category": "tool",
  "author": "cdcp998",
  "license": "MIT",
  "api": 1,
  "minPluginVersion": "1.2.0",
  "requires": [],
  "capabilities": ["network", "filesystem", "plugin-config", "plugin-internals"],
  "tags": ["价格", "监控", "比价"]
}
```

**完成标准**

- `npm test`：30 个用例全过。
- `npm run check`：无 `✗`；接受一条“声明 network 但扫描没发现”的 warning（扫描器只认 `fetch(`，代码是 `globalThis.fetch`），并在 PR 说明里写明原因。
- `npm run pack`：生成 `dist/price-watch-v1.0.0.zip`。
- README 的“唯一出站请求是 api.smzdm.com”与代码一致。

**风险**：扫描器 warning 可能被维护者要求修；若要求，另开一个独立小 PR 改 `scripts/lib.mjs` 的 `network` 正则（0.5h），不要混进模块 PR。

---

## 4. 总排期

| 日期 | 模块 | 当日产出 | 门禁 |
|---|---|---|---|
| 11-05 周四 | 决策 + beg-for-money | PR #1 提交并合并 | CI 绿，check/pack 通过 |
| 11-06 周五 | impression-card 2A + 2B 开始 | manifest、锁、删临时文件、sharp 删除开工 | 分支可构建 |
| 11-09 周一 | impression-card 2B 收尾 + 2C | 安装器移除、布局整理 | 模块测试全绿 |
| 11-10 周二 | impression-card 收尾 | PR #2 提交并合并 | CI 绿，包内无临时文件 |
| 11-11 周三 | price-watch | PR #3 提交并合并 | CI 绿，目录更新 |
| 11-12 周四 | 集成验证 + 缓冲 | 三个 Release、registry 索引、市场安装冒烟 | 索引含三条，安装成功 |
| 11-13 周五（可选） | GitHub 独立仓库 | 在个人账号 `cdcp998` 下创建三个仓库、推送、README 互链 | 需 `repo` 权限 token |

**合并顺序固定**：beg-for-money → impression-card → price-watch。  
每个 PR 合并后，下一个分支先 `git rebase main`，再重新跑 `npm run catalog`，避免 `modules/README.md` 冲突。

---

## 5. 每个 PR 的统一验收清单

```sh
# 模块自身
cd modules/<id>
npm ci --ignore-scripts
npm test

# 仓库级
cd ../..
npm run catalog
npm run check
npm run pack

# 包内容抽查
node -e "const f=require('fs');const p='dist/<id>-v<version>.zip';console.log(f.statSync(p).size)"
```

- [ ] `check` 无 `✗`
- [ ] 新增 warning 为 0（price-watch 的 `network` 扫描 warning 除外，PR 里说明）
- [ ] 包内无 `*.test.*`、`test/`、`.tmp-*`、`scripts/`
- [ ] `module.json` 的 `id/version/api` 与入口、`package.json` 一致
- [ ] README 安装路径是 `modules/<id>` + 模块市场
- [ ] 单 PR 单模块，提交信息写清修复项
- [ ] 合并后确认 Release tag：`<id>-v<version>`
- [ ] registry 分支 `index.json` 出现对应条目

---

## 6. 风险与依赖

1. **GitHub 凭据缺失**：当前环境没有 `gh`、没有 token，无法创建独立仓库或推送新仓库；模块修复本身可在本地完成。建仓任务需要先提供 token 并确认仓库归属（`aureth-labs` 还是个人账号）。
2. **sharp 政策**：方案 B 与 [TUTORIAL.md:95](../docs/TUTORIAL.md#L95) 冲突，审核可能直接拒；方案 A 是唯一不需要例外路径。
3. **扫描器误报**：`dynamic-code` 因注释触发；`network` 因 `globalThis.fetch` 漏报。前者改注释，后者接受 warning 或另开基础设施 PR。
4. **目录冲突**：三个 PR 都改 `modules/README.md`，必须串行合并；每次 rebase 后重跑 catalog。
5. **版本不可变**：合并后 Release tag 即固定，后续任何修改都要升版本；因此每个 PR 合并前必须跑完整 pack。
6. **CI `npm ci`**：没有锁文件会直接失败，锁文件是三个模块的共同硬门禁。

---

## 7. 执行顺序（一句话版）

1. 11-05：决策 → beg-for-money → 合并。
2. 11-06~11-10：impression-card（先删 sharp 安装器，再整理布局）→ 合并。
3. 11-11：price-watch → 合并。
4. 11-12：Release、registry、市场安装验收。
5. 11-13（可选）：在个人账号 `cdcp998` 下创建三个 GitHub 独立仓库并互链，需 `repo` 权限 token。
