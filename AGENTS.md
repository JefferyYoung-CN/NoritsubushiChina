# AGENTS.md

面向在本仓库工作的 AI 编码智能体的说明。仓库文档和代码本身的约定更具体时，以它们为准；本文件只记录容易做错的规则。

## 仓库范围

- 本仓库是公开前端仓库，包含 Web 应用、共享应用模块，以及 `demo/`（测试）和 `demo-showcase/`（展示）两份合成演示数据集。
- 绝不要加入授权数据或私有数据、来源受限的快照、凭据、内部文档，也不要加入指向私有工作区的引用。示例数据仅放在 `demo/` 与 `demo-showcase/`，均为合成数据。
- 除非任务明确要求，不要新增依赖、生成目录或构建产物。`apps/web/.generated/`、`apps/web/public/application-input/` 和 `apps/web/dist/` 都是生成内容且被 git 忽略；不要编辑或提交它们。

## 命令

使用 Node.js 24（`>=24.15.0 <25`；见 `.node-version`）与 npm `>=10.8.2 <12`。

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm run verify:gates
npm run demo:generate
npm run demo:generate:showcase
```

`typecheck`、`test` 和 `build` 会先准备演示资源。所有命令都应以 0 退出。检查无法在你的环境中运行时，按「未运行」上报并说明原因；绝不要上报为通过。

## 数据与资源

- 数据根由 `NORITSU_DATA_ROOT` 指定（默认 `demo`，相对仓库根解析）。`NORITSU_DEMO_SCENARIO` 选择演示测试使用的场景目录（默认 `demo-reduced`）。
- `tools/prepare-web-assets.mjs` 只消费预先生成的数据信封（envelope）；发布前必须解码并校验它们。不要让它出现授权数据路径，也不要接入私有导出流水线。
- `demo/generate.mjs` 与 `demo-showcase/generate.mjs` 分别生成测试和展示数据。改数据集就改对应脚本，再运行 `demo:generate` 或 `demo:generate:showcase`；不要手工编辑生成的 JSON。
- 演示数据必须一眼看出是合成的。不要把真实车站名、线路标识、里程或坐标抄进去。

## 测试

- 测试必须在合成演示数据集或内存测试夹具上运行。不要新增需要授权数据快照的测试。
- 保持断言强度。不要为了掩盖失败而改写测试期望；契约确实变了，就有意识地更新测试并说明。
- 新增或删除应用测试时，在同一笔改动中更新 `tools/test-application.mjs` 里的 `EXPECTED_TEST_FILES` 和 `EXPECTED_TESTS`。
- 改动校验、类型检查或测试发现时，要附带一条反向检查，并确认它确实因预期原因失败。

## 代码

- 在边界处校验不可信输入，返回冻结的、已校验的值。不要把原始载荷结构泄漏进视图或存储。
- 模块保持职责聚焦，单个文件控制在 500 行左右；超过就按职责拆分。
- 过时代码优先删除，不要新增兼容层。
- 不直观的决定要留一行短注释，写明原因和已知限制。避免叙述改动过程的注释。
- UI 工作必须覆盖加载、空、错误、重试和反馈状态，并保持键盘可访问。

## 分支与 CI

- 改动一律提交到 `dev`。推送到 `dev` 会自动构建并部署测试站。
- 一个阶段的开发完成时，开 PR `dev` → `main`，通过 CI 后合并。合并到 `main` 后先执行类型检查、测试和门禁，全部通过后进入 `production` 环境自动部署正式站。
- `main` 只接收阶段性合并，不直接在上面开发；**不要直接推 `main`**——分支保护要求 `check` 通过，直推会被拒（`GH006`）。
- 合并后把 `main` 合回 `dev`（`git checkout dev && git merge main`），避免长期分叉。
- CI 红了先看 GitHub Actions 里红的步骤：日志会写到文件与行号，可直接定位。
- `ci.yml` 检查面向 `main` 的 PR 和推送到 `main` 的改动。`deploy.yml` 也可手动选择 `dev` 或 `production`。

## Git 与评审

- 在 `dev` 分支完成本任务改动且本地相关检查（如 `npm run typecheck`、`npm test`、`npm run build`、`npm run verify:gates` 等适用项）全部通过后，主会话可核对 `git diff`、仅暂存本任务改动并自动提交与 `git push origin dev`，以触发测试站自动部署；若检查未通过、无法在当前环境运行、当前不在 `dev` 或存在未明冲突，不得自动提交或推送。
- 不要推送 `main`、强推、打 `git tag` 或发布正式版本；这些仍由维护者来做。被委派的子代理默认不执行 `git commit` / `git push`，由主会话验收后统一提交与推送。
- 提交保持聚焦。不要提交生成产物、数据文件、编辑器配置或与本机相关的路径。
- 提交信息与拉取请求正文里，写清行为变更及其原因。不要引用私有系统、内部任务标识或私有路径。
