import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

const base = process.env.EVALUATION_BASE_URL ?? "http://127.0.0.1:3000";
const dataset = JSON.parse(fs.readFileSync(path.join(process.cwd(), "evaluation", "dataset.json"), "utf8"));
const resultsPath = path.resolve(process.env.EVALUATION_RESULTS_PATH ?? path.join(process.cwd(), "evaluation", "results", "latest.json"));
const reuse = process.argv.includes("--reuse");
const previous = reuse ? JSON.parse(fs.readFileSync(resultsPath, "utf8")) : null;
const startedAt = previous?.startedAt ?? new Date().toISOString();
const planRuns = previous?.rawRecords ?? [];
let reviewResult = previous?.review;
let coordinationResult = previous?.preferenceCoordination;
let demoToken;

async function request(urlPath, options = {}) {
  const response = await fetch(`${base}${urlPath}`, options);
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { error: text.slice(0, 500) }; }
  return { response, body };
}

function jsonOptions(body) {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

async function mustRequest(urlPath, options = {}) {
  const result = await request(urlPath, options);
  if (!result.response.ok) throw new Error(`HTTP ${result.response.status}: ${result.body.error ?? "请求失败"}`);
  return result.body;
}

async function latestRecord(activity, kind) {
  const body = await mustRequest(`/api/activities/${activity.organizerToken}/ai-records`);
  const record = body.records.filter((item) => item.kind === kind).at(-1);
  if (!record) throw new Error(`缺少 ${kind} AI 记录`);
  return record;
}

function assertReuseCompatible(previous, model) {
  if (previous.datasetVersion !== dataset.version || previous.model !== model) {
    throw new Error("复用记录的数据集版本或模型与当前评测配置不一致");
  }
  const expectedIds = dataset.samples.flatMap((sample) => sample.id === dataset.repeatedSampleId ? [sample.id, sample.id, sample.id] : [sample.id]);
  const runs = previous.rawRecords ?? [];
  if (runs.length !== expectedIds.length || runs.some((run, index) => {
    const sample = dataset.samples.find((item) => item.id === expectedIds[index]);
    return run.sampleId !== expectedIds[index] || !isDeepStrictEqual(run.brief, sample?.brief) || typeof run.prompt !== "string";
  })) {
    throw new Error("复用记录的样本集合、简报或提示词与当前数据集不一致");
  }
  if (!isDeepStrictEqual(previous.annotations, { review: dataset.review.annotations, hardConflicts: dataset.hardConflictAnnotations }) || typeof previous.review?.prompt !== "string") {
    throw new Error("复用记录的人工标注或红队提示词与当前数据集不一致");
  }
}

async function generatePlanRun(sample, activity) {
  const result = await request(`/api/activities/${activity.organizerToken}/plans`, { method: "POST" });
  const record = await latestRecord(activity, "plans");
  const run = {
    sampleId: sample.id,
    brief: sample.brief,
    rawResponse: record.rawResponse,
    prompt: record.prompt,
    schemaValid: record.schemaValid,
    businessValid: record.businessValid,
    durationMs: record.durationMs,
    status: record.status,
    error: record.error ?? (result.response.ok ? null : result.body.error ?? `HTTP ${result.response.status}`),
    requestId: record.requestId,
    createdAt: record.createdAt,
  };
  planRuns.push(run);
  console.log(JSON.stringify({ sampleId: sample.id, status: run.status, schemaValid: run.schemaValid, businessValid: run.businessValid, durationMs: run.durationMs }));
}

try {
  if (!reuse) {
    for (const sample of dataset.samples) {
      const created = await mustRequest("/api/activities", jsonOptions(sample.brief));
      await generatePlanRun(sample, created);
      if (sample.id === dataset.repeatedSampleId) {
        await generatePlanRun(sample, created);
        await generatePlanRun(sample, created);
      }
    }

    const demo = await mustRequest("/api/demo", { method: "POST" });
    demoToken = demo.organizerToken;
    const initialState = await mustRequest(`/api/activities/${demoToken}/final-pack`);
    coordinationResult = initialState.pack.sections.preferenceCoordination;
    await mustRequest(`/api/activities/${demoToken}/final-pack/revision`, { method: "POST" });
    const reviewed = await request(`/api/activities/${demoToken}/reviews`, { method: "POST" });
    const reviewRecord = await latestRecord(demo, "red_team");
    reviewResult = {
      status: reviewRecord.status,
      durationMs: reviewRecord.durationMs,
      requestId: reviewRecord.requestId,
      rawResponse: reviewRecord.rawResponse,
      prompt: reviewRecord.prompt,
      error: reviewRecord.error ?? (reviewed.response.ok ? null : reviewed.body.error ?? `HTTP ${reviewed.response.status}`),
      issues: reviewed.response.ok ? reviewed.body.review.issues : [],
    };
    console.log(JSON.stringify({ reviewStatus: reviewResult.status, issueCount: reviewResult.issues.length, durationMs: reviewResult.durationMs }));
  }

  const evaluationConfig = await mustRequest("/api/evaluations/summary");
  if (reuse) {
    assertReuseCompatible(previous, evaluationConfig.model);
    console.log(JSON.stringify({ mode: "reuse", planAttempts: planRuns.length, reviewStatus: reviewResult.status }));
  }
  const summary = await mustRequest("/api/evaluations/summary", jsonOptions({
    repeatedSampleId: dataset.repeatedSampleId,
    planRuns,
    review: { annotations: dataset.review.annotations, issues: reviewResult.issues },
    hardConflicts: { annotations: dataset.hardConflictAnnotations, coordination: coordinationResult },
  }));
  const results = {
    datasetVersion: dataset.version,
    startedAt,
    finishedAt: reuse ? previous.finishedAt : new Date().toISOString(),
    recalculatedAt: reuse ? new Date().toISOString() : null,
    model: evaluationConfig.model,
    realAi: true,
    methodology: {
      structured: "结构校验通过次数 / 全部方案生成尝试；保留结果还必须通过业务校验。",
      budget: "加入 10% 预备金后不超过简报预算的方案数 / 所有结构合法方案数。",
      repeated: "S01 使用同一简报生成 3 次，规范化后的完整方案签名互不相同。",
      risk: "命中人工标注风险的 AI 问题数 / 人工标注风险总数；该标注的任一备选关键词出现即计为命中。",
      hardConflict: "确定性协调结果识别的人工标注硬冲突数 / 人工标注硬冲突总数。",
    },
    methodologyCorrections: [
      "首轮把标注关键词误设为全部同时出现，风险命中 37.5%、硬冲突识别 66.7%；数据集设计为备选同义词，修正为任一命中后用同一批原始记录重算。",
      "首轮保留结果结构有效率的分母误写为保留数；修正为结构合法数。首轮 14 次均保留，因此该指标数值不变。",
      "审查后将重复生成签名从名称、流程和预算扩展为规范化后的完整方案对象，覆盖分工、风险、物料和待核实项；使用同一批真实输出重算。",
      "首轮快照用于保留当时的指标与原始响应，未包含提示词字段；最新结果从应用 AI 记录补齐 14 份方案提示词和 1 份红队提示词，首轮快照保持原样。",
    ],
    metrics: summary.metrics,
    acceptance: summary.acceptance,
    runs: summary.runs,
    failures: summary.failures,
    riskMatches: summary.riskMatches,
    hardConflictMatches: summary.hardConflictMatches,
    annotations: { review: dataset.review.annotations, hardConflicts: dataset.hardConflictAnnotations },
    rawRecords: planRuns,
    review: reviewResult,
    preferenceCoordination: coordinationResult,
  };

  const serialized = JSON.stringify(results, null, 2);
  if (/sk-[A-Za-z0-9]{16,}/.test(serialized)) throw new Error("评测结果包含疑似 API Key，已停止写入");
  fs.mkdirSync(path.join(process.cwd(), "evaluation", "results"), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), "evaluation", "results", "latest.json"), serialized);

  const rows = summary.runs.map((run) => `| ${run.sampleId} | ${run.structureValid ? "通过" : "失败"} | ${run.retained ? "保留" : "剔除"} | ${run.budgetCompliant ? "遵守" : "超预算"} | ${run.planNames.join(" / ") || "—"} | ${run.durationMs} |`);
  const riskRows = summary.riskMatches.map((match) => `| ${match.id} | ${match.description} | ${match.hit ? "命中" : "未命中"} |`);
  const hardRows = summary.hardConflictMatches.map((match) => `| ${match.id} | ${match.description} | ${match.hit ? "识别" : "未识别"} |`);
  const report = `# AI 活动策划助手真实评测报告

- 评测时间：${results.startedAt} 至 ${results.finishedAt}${results.recalculatedAt ? `；口径修正后重算时间：${results.recalculatedAt}` : ""}
- 数据集：${dataset.version}；12 个固定简报，S01 重复 3 次，共 ${planRuns.length} 次方案生成；另有 1 次真实红队评审。
- 模型：${results.model}；调用 DeepSeek OpenAI 兼容 API，JSON Output，60 秒超时，失败重试 1 次。
- 数据性质：全部为合成活动与偏好，不包含 API Key、访问令牌或完整参与者偏好回答。
- 原始记录：\`evaluation/results/latest.json\`（提示词、原始响应、请求 ID、校验、耗时、失败原因与人工标注）。

## 聚合指标

| 指标 | 实测 | 验收 | 结果 |
| --- | ---: | ---: | --- |
| 结构化输出有效率 | ${summary.metrics.structuredEffectiveRate}% | 100% | ${summary.acceptance.structured ? "通过" : "未通过"} |
| 保留结果结构有效率 | ${summary.metrics.retainedStructureRate}% | 100% | ${summary.acceptance.structured ? "通过" : "未通过"} |
| 预算约束遵守率 | ${summary.metrics.budgetAdherenceRate}% | ≥90% | ${summary.acceptance.budget ? "通过" : "未通过"} |
| 红队人工标注风险命中率 | ${summary.metrics.riskHitRate}% | ≥80% | ${summary.acceptance.risk ? "通过" : "未通过"} |
| 演示硬冲突识别率 | ${summary.metrics.hardConflictIdentificationRate}% | 100% | ${summary.acceptance.hardConflict ? "通过" : "未通过"} |
| 同一简报三次生成差异性 | ${summary.metrics.repeatedGenerationDistinct ? "三次均不同" : "存在重复"} | 三次不得完全重复 | ${summary.acceptance.repeated ? "通过" : "未通过"} |

尝试 ${summary.metrics.planAttempts} 次；结构合法 ${summary.metrics.schemaValidCount} 次；保留 ${summary.metrics.retainedCount} 次；失败或剔除 ${summary.failures.length} 次。失败记录不伪造为成功。

风险命中采用可复核的词法代理指标：AI 问题文本包含人工标注的任一备选关键词即计为命中。它证明标注主题被提及，不等于对语义充分性的人工评分；R07「不接受饮酒硬冲突」未命中，说明该场景仍需人工复核，不能表述为完美语义识别。

## 方案生成明细

| 样本 | 结构 | 结果 | 预算 | 方案名称 | 耗时 ms |
| --- | --- | --- | --- | --- | ---: |
${rows.join("\n")}

## 红队人工标注对照

人工标注在调用前写入 \`evaluation/dataset.json\`。命中规则为问题描述、依据或建议包含该标注的任一备选关键词。

| 标注 | 风险 | AI 结果 |
| --- | --- | --- |
${riskRows.join("\n")}

## 演示硬冲突识别

| 标注 | 硬冲突 | 确定性协调结果 |
| --- | --- | --- |
${hardRows.join("\n")}

## 口径修正记录

${results.methodologyCorrections.map((note) => `- ${note}`).join("\n")}

首轮原始结果保留在 \`evaluation/results/initial-all-keywords.json\` 与 \`evaluation/results/initial-report.md\`，未覆盖或篡改。

## 失败与修正说明

${summary.failures.length ? summary.failures.map((failure) => `- ${failure.sampleId}：${failure.error}`).join("\n") : "- 无失败记录。"}

原始输出仅作为评测证据保留，不直接进入用户方案列表。结构或业务校验失败的记录会被应用拒绝并单独披露；预算由确定性规则重新计算，不采信 AI 自报总价。
`;
  fs.writeFileSync(path.join(process.cwd(), "evaluation", "report.md"), report);
  console.log(JSON.stringify({ metrics: summary.metrics, acceptance: summary.acceptance, report: "evaluation/report.md" }));
  if (!Object.values(summary.acceptance).every(Boolean)) process.exitCode = 1;
} finally {
  if (demoToken) await request("/api/demo?reset=1", { method: "POST" });
}
