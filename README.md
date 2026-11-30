# AI 活动策划助手

面向班级、社团和校园活动组织者的活动编排原型。组织者输入活动简报后，系统生成三种方案并比较预算、准备成本和机会成本；参与者匿名提交时间与形式偏好；组织者关闭收集后，可让 AI 基于偏好快照生成可编辑的调整建议；AI 红队从四个视角检查风险；组织者处理问题后锁定不可变执行包。

## 三个核心亮点

1. **多方案机会成本比选**：省钱、高参与、易执行三个方案使用同一简报，展示额外预算换来什么、牺牲什么。
2. **AI 活动红队评审**：检查预算、执行难度、参与者体验和场地安全；P0/P1 阻断定稿，P2 需解决或说明接受原因。
3. **参与者偏好协调与方案调整**：匿名收集时间、形式、饮食和无障碍需求，识别硬冲突与少数偏好；一键演示预置 8 份已关闭偏好，组织者可继续体验 AI 调整、预览、二次编辑并确认新版本。

## 快速开始

要求 Node.js 22。详细部署、备份与恢复见 [部署说明](docs/DEPLOYMENT.md)。

```bash
npm ci
cp .env.example .env.local
npm run dev
```

访问 `http://127.0.0.1:3000/`。可直接点击“一键载入演示活动与偏好”，无需 API Key。每次点击都会重建演示：载入 3 个候选方案、1 个选定版本和 8 份已关闭偏好，停在 AI 调整前；旧演示链接随即失效，旧格式演示也会自动重建，普通活动不受影响。配置 `DEEPSEEK_API_KEY` 后可使用真实方案生成、偏好调整与红队评审。应用继续使用原 SQLite 数据库；升级前可运行备份命令，普通旧实验活动不会自动删除。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 本地开发 |
| `npm test` | HTTP 接缝测试 |
| `npm run typecheck` | TypeScript 检查 |
| `npm run build` | 生产构建 |
| `npm run evaluate:ai` | 真实 DeepSeek 12 例方案评测，需先启动应用并配置密钥 |
| `npm run evaluate:adjustments` | 真实 DeepSeek 3 例偏好调整评测，需先启动应用并配置密钥 |
| `npm run db:backup -- backups/activity.db` | 一致性数据库备份 |
| `npm run db:restore -- backups/activity.db data/restored.db` | 另存恢复，不覆盖当前数据库 |

## 交付导航

- [项目说明与 AI 策略](docs/PROJECT.md)
- [测试与验收报告](docs/TEST_REPORT.md)
- [真实 AI 评测报告](evaluation/report.md)
- [偏好驱动调整真实评测](evaluation/adjustment-report.md)
- [浏览器验收 JSON](evaluation/acceptance-12.json)
- [优化回归验收 JSON](evaluation/acceptance-19.json)
- [演示录屏（104.8 秒）](evaluation/demo-recording.webm)
- [执行包 PDF 样品](evaluation/demo-execution-pack.pdf)
- [验收截图](evaluation/screenshots/)
- [部署与数据维护](docs/DEPLOYMENT.md)
- [经验复盘](docs/RETROSPECTIVE.md)
- [领域术语](../CONTEXT.md)
- [产品规格](../.scratch/activity-planner/spec.md)
- [抛弃式交互原型](prototype/activity-planner.html)

## 数据与隐私

活动组织者和参与者使用不同随机令牌访问，不要求登录。偏好回答不收集姓名或学号。活动可主动删除；应用启动时及每 24 小时自动清理活动日期已过 30 天的数据，活动访问也会触发补充清理。演示数据在组织者、参与者和执行包页面持续标记为合成数据。

本仓库不提交真实 `.env` / `.env.local`、SQLite 数据、访问令牌或 API Key；仅保留空值 `.env.example`。活动链接本身是访问凭证，不应公开发布。
