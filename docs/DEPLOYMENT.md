# 部署与数据维护

> 验证状态：Docker 部署、HTTP 自动化测试、TypeScript 类型检查和生产构建已于 2026-12-01 验证通过，详见文末“验证状态”。

## 运行要求

- Docker Engine 与 Docker Compose v2
- Node.js 22（仅本地开发、测试和数据库脚本需要）
- 可选：DeepSeek API Key。未配置时，一键合成演示仍可使用，真实 AI 方案生成、偏好调整与红队评审不可用。

## Docker Compose 启动

在 `activity-assistant` 目录执行：

```powershell
Copy-Item .env.example .env
# 按需在 .env 中填写 DEEPSEEK_API_KEY；不要提交该文件
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:3000/api/health
```

健康检查应返回 `{"status":"ok","database":"ok"}`。访问 `http://127.0.0.1:3000/`，点击“一键载入演示活动与偏好”。每次点击都会重建演示并生成新链接，载入内容停在偏好已关闭、AI 调整前；旧格式演示会自动重建，普通活动不受影响。

应用使用命名卷 `activity-assistant-data`，数据库位于卷内 `/data/activity.db`。停止、重新构建或重启容器不会删除该卷。只有显式执行 `docker compose down -v` 才会删除数据。

## 本地启动

```powershell
Copy-Item .env.example .env.local
npm ci
npm run dev
```

本地数据库默认写入被 Git 忽略的 `data/activity.db`。

## 停止与重启

```powershell
docker compose stop app
docker compose start app
docker compose logs --tail=100 app
```

停止前请确认没有正在写入的请求。备份也应在应用停止后进行。

## 备份

### Docker 命名卷

```powershell
New-Item -ItemType Directory -Force backups | Out-Null
docker compose stop app
docker run --rm -v activity-assistant-data:/data -v "${PWD}/backups:/backups" alpine tar czf /backups/activity-data.tgz /data
docker compose start app
```

`activity-data.tgz` 包含完整 SQLite 数据目录。备份文件可能含活动令牌和偏好数据，应按私人数据处理，不要提交到仓库。

### 本地数据库

```powershell
npm run db:backup -- backups/activity.db
```

脚本执行 `PRAGMA integrity_check`，通过 `VACUUM INTO` 生成一致性快照，并拒绝覆盖已有文件。

### 原库结构升级

应用继续使用原 SQLite 文件，启动时在事务中补齐偏好快照、调整建议、方案来源和冲突关联结构，不另建运行数据库，也不自动删除旧活动。旧实验数据不承诺兼容读取；需要演示旧场景时，应新建活动。每次点击一键演示会重建 `is_demo = 1` 的演示活动，只保留现有删除审计，不保留完整备份；普通活动不会被该操作删除。

升级前先停止应用并备份：

```powershell
npm run db:backup -- backups/activity-before-upgrade.db
npm run start
```

升级后检查 `/api/health` 返回 `{"status":"ok","database":"ok"}`。如结构升级失败，停止应用并保留失败现场，使用备份另存恢复排查；不要直接删除原库。

## 恢复

### 命名卷

```powershell
docker compose stop app
# 以下命令会覆盖容器内数据，执行前确认备份可用
docker run --rm -v activity-assistant-data:/data -v "${PWD}/backups:/backups" alpine sh -c "rm -rf /data/* && tar xzf /backups/activity-data.tgz -C /"
docker compose start app
```

### 不覆盖当前数据库的本地恢复

```powershell
npm run db:restore -- backups/activity.db data/restored.db
```

脚本校验备份完整性并另存为 `data/restored.db`，不会覆盖当前数据库。停止应用后，将 `DATABASE_PATH` 指向该文件再启动。

## 保留任务

- 组织者可在编排台主动删除活动。
- 应用启动时立即清理一次，运行期间每 24 小时自动清理活动日期已过 30 天的数据；活动访问也会触发补充清理。
- `RETENTION_AUTO_PURGE=1` 为默认值，设为 `0` 可关闭应用内定时清理。Compose 当前以单应用实例运行，不依赖独立定时服务。
- 如需立即手动清理，在 `.env` 配置随机 `RETENTION_ADMIN_TOKEN`，再调用 `POST /api/maintenance/retention`。未配置时接口返回 503，令牌错误返回 401。

```powershell
# RETENTION_ADMIN_TOKEN 从 .env 读取，不要写进命令历史或提交到仓库
curl -X POST -H "Authorization: Bearer $env:RETENTION_ADMIN_TOKEN" http://127.0.0.1:3000/api/maintenance/retention
```

追加 `?history=1` 可读取最近 100 条脱敏删除审计。自动清理与手动清理共用同一幂等删除实现。

## 安全边界

- `.dockerignore` 排除 `.env*`、`data/`、`node_modules/`、`.next/` 和测试产物。
- Compose 通过环境变量传入 API Key，不把密钥写入镜像。
- 活动链接即访问凭证，分享链接时需谨慎。
- 生产公网部署还应配置 HTTPS、访问限流和备份加密；这些不属于课程原型范围。

## 验证状态

截至 2026-12-01：

- Docker 部署已通过：用户已在具备 Docker Engine 与 Docker Compose v2 的本机完成容器部署验证。
- HTTP 自动化测试通过：17 个文件、71 个用例全部通过（`npm test`）。
- TypeScript 类型检查通过（`npm run typecheck`）。
- 生产构建通过（`npm run build`，Next.js 16.4.6）。
- Windows 桌面安装包 0.1.5 已基于提交 `ee7aede` 重新构建，见根目录 README 的桌面版说明。

生产公网部署所需的 HTTPS、访问限流和备份加密仍不在课程原型验证范围内。
