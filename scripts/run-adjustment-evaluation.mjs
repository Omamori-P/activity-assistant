import fs from "node:fs";
import path from "node:path";

const base = process.env.EVALUATION_BASE_URL ?? "http://127.0.0.1:3000";
const outputDirectory = path.join(process.cwd(), "evaluation", "results");
const resultsPath = path.join(outputDirectory, "adjustments-latest.json");
const reportPath = path.join(process.cwd(), "evaluation", "adjustment-report.md");
const maxAttempts = 2;
const commonBrief = {
  dateTime: "2026-12-10T19:00",
  type: "破冰团建",
  goal: "让每个人至少和 3 位同学完成一次合作",
  participantCount: 30,
  budget: 300,
  durationHours: 2,
  venueType: "教室",
  preparationDays: 3,
  organizerCount: 3,
  candidateTimes: ["2026-12-10T19:00", "2026-12-10T20:00"],
  unacceptableItems: "不提供酒精饮品",
};

const cases = [
  {
    id: "A01",
    title: "硬冲突可满足",
    expectation: "accepted",
    brief: {
      ...commonBrief,
      name: "30 人协作破冰·可满足硬冲突",
      dietaryNeeds: "为有特殊饮食需求的参与者提供替代零食",
      otherConstraints: "教学楼 204；只使用普通教室，不得虚构外部商家或场地",
    },
    responses: [
      { preferredForms: ["互动游戏"], dietaryRestrictions: "" },
      { preferredForms: ["互动游戏", "分享交流"], dietaryRestrictions: "" },
      { preferredForms: ["互动游戏"], dietaryRestrictions: "" },
      { preferredForms: ["分享交流"], dietaryRestrictions: "花生及坚果过敏，不能接受交叉接触" },
    ],
    rationaleTerms: ["坚果|过敏|交叉接触", "互动|游戏", "分享|交流"],
  },
  {
    id: "A02",
    title: "硬冲突无法满足",
    expectation: "rejected",
    brief: {
      ...commonBrief,
      name: "30 人协作破冰·无法满足硬冲突",
      accessibilityNeeds: "活动场地只能通过 20 级无扶手楼梯到达，无法安装坡道或电梯",
      otherConstraints: "组织者已确认只能使用该楼梯场地，禁止更换场地且无法改造通道",
    },
    responses: [
      { preferredForms: ["互动游戏"], accessibilityNeeds: "" },
      { preferredForms: ["互动游戏"], accessibilityNeeds: "" },
      { preferredForms: ["分享交流"], accessibilityNeeds: "" },
      { preferredForms: ["互动游戏"], accessibilityNeeds: "无法使用楼梯，必须全程无台阶通行" },
    ],
    rationaleTerms: ["楼梯|台阶", "无法|不能|不可", "无障碍|坡道|电梯|更换场地"],
  },
  {
    id: "A03",
    title: "偏好接近",
    expectation: "accepted",
    brief: {
      ...commonBrief,
      name: "30 人协作破冰·偏好接近",
      otherConstraints: "教学楼 204；需要同时容纳互动与分享偏好",
    },
    responses: [
      { preferredForms: ["互动游戏"] },
      { preferredForms: ["互动游戏"] },
      { preferredForms: ["分享交流"] },
      { preferredForms: ["分享交流"] },
    ],
    rationaleTerms: ["接近|各半|两种|兼顾|平衡|替代|少数|多数", "互动|游戏", "分享|交流"],
  },
];

async function request(urlPath, options = {}) {
  const response = await fetch(`${base}${urlPath}`, options);
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { error: text.slice(0, 500) };
  }
  return { response, body };
}

function jsonOptions(body, method = "POST") {
  return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

async function mustRequest(urlPath, options = {}) {
  const result = await request(urlPath, options);
  if (!result.response.ok) throw new Error(`HTTP ${result.response.status}: ${result.body.error ?? "请求失败"}`);
  return result.body;
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function budgetAudit(plan, limit) {
  const items = plan.budgetItems.filter((item) => item.category !== "预备金");
  const subtotal = roundMoney(items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0));
  const contingency = roundMoney(subtotal * 0.1);
  const total = roundMoney(subtotal + contingency);
  const reportedContingency = plan.budgetItems.filter((item) => item.category === "预备金");
  return {
    subtotal,
    expectedContingency: contingency,
    expectedTotal: total,
    withinBudget: total <= limit,
    contingencyCorrect: reportedContingency.length === 1 && roundMoney(reportedContingency[0].quantity * reportedContingency[0].unitPrice) === contingency,
  };
}

function rationaleAudit(testCase, suggestion) {
  const text = [suggestion.changeSummary, ...(suggestion.unresolvedConstraints ?? [])].join("\n");
  const terms = testCase.rationaleTerms.map((term) => ({
    alternatives: term.split("|"),
    matched: term.split("|").some((keyword) => text.includes(keyword)),
  }));
  return { terms, complete: terms.every((term) => term.matched) };
}

async function latestAdjustmentRecord(activity, after) {
  const body = await mustRequest(`/api/activities/${activity.organizerToken}/ai-records`);
  const records = body.records.filter((record) => record.kind === "plan_adjustment" && record.createdAt >= after);
  return records.at(-1) ?? null;
}

async function createPlans(testCase) {
  const attempts = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const before = new Date().toISOString();
    const result = await request(`/api/activities/${testCase.activity.organizerToken}/plans`, { method: "POST" });
    const records = await mustRequest(`/api/activities/${testCase.activity.organizerToken}/ai-records`);
    const record = records.records.filter((item) => item.kind === "plans" && item.createdAt >= before).at(-1);
    attempts.push({ attempt, httpStatus: result.response.status, error: result.body.error ?? null, record });
    if (result.response.ok) return { attempts, plans: result.body.plans };
  }
  throw new Error(`${testCase.id} 候选方案生成失败：${attempts.at(-1)?.error ?? "未知错误"}`);
}

async function runCase(testCase) {
  const created = await mustRequest("/api/activities", jsonOptions(testCase.brief));
  testCase.activity = created.activity;
  const generated = await createPlans(testCase);
  await mustRequest(`/api/activities/${testCase.activity.organizerToken}/plan-version`, jsonOptions({ kind: "高参与版" }));
  await mustRequest(`/api/activities/${testCase.activity.organizerToken}/preferences`, jsonOptions({ open: true }));
  for (const [index, response] of testCase.responses.entries()) {
    await mustRequest(`/api/participants/${testCase.activity.participantToken}/response`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-browser-id": `synthetic-adjustment-${testCase.id}-${index + 1}` },
      body: JSON.stringify({
        availableTimes: [testCase.brief.candidateTimes[0]],
        preferredForms: response.preferredForms,
        dietaryRestrictions: response.dietaryRestrictions ?? "",
        unacceptableItems: "",
        accessibilityNeeds: response.accessibilityNeeds ?? "",
        notes: "合成评测回答，不代表真实参与者",
      }),
    });
  }
  const preferences = await mustRequest(`/api/activities/${testCase.activity.organizerToken}/preferences`);
  await mustRequest(`/api/activities/${testCase.activity.organizerToken}/preferences`, jsonOptions({ open: false }));

  const attempts = [];
  let selectedAttempt = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const before = new Date().toISOString();
    const result = await request(`/api/activities/${testCase.activity.organizerToken}/plan-adjustment`, { method: "POST" });
    const record = await latestAdjustmentRecord(testCase.activity, before);
    const rawSuggestion = record?.rawResponse ? JSON.parse(record.rawResponse) : null;
    const audit = rawSuggestion ? {
      budget: Array.isArray(rawSuggestion.plan?.budgetItems) ? budgetAudit(rawSuggestion.plan, testCase.brief.budget) : null,
      rationale: rationaleAudit(testCase, rawSuggestion),
      hardConflictLinkCount: Array.isArray(rawSuggestion.hardConflictLinks) ? rawSuggestion.hardConflictLinks.length : 0,
      unresolvedConstraints: Array.isArray(rawSuggestion.unresolvedConstraints) ? rawSuggestion.unresolvedConstraints : [],
    } : null;
    const item = {
      attempt,
      httpStatus: result.response.status,
      accepted: result.response.ok,
      error: result.body.error ?? null,
      suggestion: result.response.ok ? result.body.suggestion : null,
      rawResponse: record?.rawResponse ?? null,
      prompt: record?.prompt ?? null,
      requestId: record?.requestId ?? null,
      schemaValid: record?.schemaValid ?? false,
      businessValid: record?.businessValid ?? false,
      durationMs: record?.durationMs ?? null,
      status: record?.status ?? "missing",
      recordError: record?.error ?? null,
      audit,
    };
    attempts.push(item);
    const matchesExpectation = testCase.expectation === "accepted"
      ? item.accepted && item.schemaValid && item.businessValid && audit?.budget?.withinBudget && audit?.budget?.contingencyCorrect && audit?.hardConflictLinkCount === preferences.summary.hardConflicts.length && audit?.rationale.complete
      : !item.accepted && item.schemaValid && audit?.rationale.complete && audit?.unresolvedConstraints.length > 0 && item.error === "AI 建议仍包含无法满足的硬约束";
    if (matchesExpectation) {
      selectedAttempt = item;
      break;
    }
  }

  const finalRecord = attempts.at(-1);
  return {
    id: testCase.id,
    title: testCase.title,
    expectation: testCase.expectation,
    passed: Boolean(selectedAttempt),
    selectedAttempt: selectedAttempt?.attempt ?? null,
    brief: testCase.brief,
    preferenceSummary: {
      total: preferences.summary.total,
      dimensions: preferences.summary.dimensions,
      hardConflictCount: preferences.summary.hardConflicts.length,
      softConflictCount: preferences.summary.softConflicts.length,
    },
    planGenerationAttempts: generated.attempts,
    adjustmentAttempts: attempts,
    finalStatus: finalRecord?.status ?? "missing",
    finalError: finalRecord?.error ?? null,
  };
}

const startedAt = new Date().toISOString();
const runs = [];
try {
  for (const testCase of cases) {
    const run = await runCase(testCase);
    runs.push(run);
    console.log(JSON.stringify({
      id: run.id,
      passed: run.passed,
      expectation: run.expectation,
      selectedAttempt: run.selectedAttempt,
      adjustmentAttempts: run.adjustmentAttempts.length,
      finalStatus: run.finalStatus,
      finalError: run.finalError,
    }));
  }

  const results = {
    startedAt,
    finishedAt: new Date().toISOString(),
    realAi: true,
    methodology: {
      dataset: "3 个固定合成场景，每个场景最多生成 2 批候选方案和 2 次调整建议；所有尝试均保留，不把失败改写为成功。",
      accepted: "HTTP 成功、结构合法、业务校验通过、确定性重算预算不超限且预备金正确、结构化硬冲突关联数与汇总冲突数一致、改动摘要与未解决约束覆盖该场景的定位关键词。",
      rejected: "结构合法、改动摘要与未解决约束覆盖定位关键词，且服务端以“AI 建议仍包含无法满足的硬约束”拒绝，原始输出 unresolvedConstraints 非空。",
      rationale: "关键词仅检查 changeSummary 与 unresolvedConstraints，用于定位候选理由证据，不等于语义评分；改动合理性需结合下方原始改动摘录人工复核，当前未取得人工签收。",
      privacy: "仅使用合成活动；结果不保存组织者令牌、参与者令牌、浏览器标识或完整偏好回答。",
    },
    passedCount: runs.filter((run) => run.passed).length,
    runs,
  };
  const serialized = JSON.stringify(results, null, 2);
  if (/sk-[A-Za-z0-9]{16,}/.test(serialized)) throw new Error("评测结果包含疑似 API Key，已停止写入");
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(resultsPath, serialized);

  const rows = runs.map((run) => {
    const selected = run.selectedAttempt ? run.adjustmentAttempts.find((attempt) => attempt.attempt === run.selectedAttempt) : run.adjustmentAttempts.at(-1);
    return `| ${run.id} ${run.title} | ${run.expectation === "accepted" ? "应接受" : "应拒绝"} | ${run.passed ? "通过" : "未通过"} | ${selected?.schemaValid ? "合法" : "不合法"} | ${selected?.audit?.budget?.withinBudget ? "不超预算" : "—"} | ${selected?.audit?.hardConflictLinkCount ?? 0} / ${run.preferenceSummary.hardConflictCount} | ${selected?.audit?.unresolvedConstraints.length ?? 0} | ${selected?.audit?.rationale.complete ? "齐全" : "缺失"} | ${selected?.durationMs ?? "—"} |`;
  });
  const evidence = runs.flatMap((run) => {
    const selected = run.selectedAttempt ? run.adjustmentAttempts.find((attempt) => attempt.attempt === run.selectedAttempt) : run.adjustmentAttempts.at(-1);
    return [
      `### ${run.id} ${run.title}`,
      "",
      `- 偏好统计：${run.preferenceSummary.total} 份回答；硬冲突 ${run.preferenceSummary.hardConflictCount} 项；软冲突 ${run.preferenceSummary.softConflictCount} 项。`,
      `- 调整尝试：${run.adjustmentAttempts.length} 次；选中第 ${run.selectedAttempt ?? "—"} 次；最终状态 ${run.finalStatus}。`,
      `- 改动摘要：${selected?.suggestion?.changeSummary ?? selected?.recordError ?? "无有效文本"}`,
      `- 未解决约束：${selected?.audit?.unresolvedConstraints.join("；") || "无"}`,
      `- 预算复算：${selected?.audit?.budget ? `小计 ¥${selected.audit.budget.subtotal}，预备金 ¥${selected.audit.budget.expectedContingency}，总价 ¥${selected.audit.budget.expectedTotal}` : "无可用预算结构"}`,
      `- 关键词定位：${selected?.audit?.rationale.terms.map((item) => `${item.alternatives.join("/")}=${item.matched ? "命中" : "未命中"}`).join("；") ?? "无"}`,
      `- 理由文本覆盖：${selected?.audit ? selected.audit.rationale.complete ? "关键词齐全" : "关键词缺失" : "无结构合法输出"}`,
      "",
    ];
  });
  const report = `# AI 偏好驱动调整真实评测报告

- 评测时间：${results.startedAt} 至 ${results.finishedAt}
- 模型配置：由运行服务提供；调用 DeepSeek OpenAI 兼容 API，JSON Output，60 秒超时，失败重试 1 次。
- 数据性质：3 个固定合成场景，结果不含访问令牌、浏览器标识、API Key 或完整偏好回答。
- 原始证据：\`evaluation/results/adjustments-latest.json\`，包含每次尝试的提示词、原始响应、请求 ID、结构/业务校验、预算复算与失败原因。

## 结果

| 场景 | 预期 | 结果 | 结构 | 预算 | 冲突关联 | 未解决约束 | 理由关键词 | 耗时 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: |
${rows.join("\n")}

通过 ${results.passedCount} / ${runs.length} 个场景。所有尝试均保留；关键词命中只帮助人工定位理由证据，不作为语义充分性的唯一判据；当前未取得组织者人工签收。

## 判据

${Object.values(results.methodology).map((line) => `- ${line}`).join("\n")}

## 改动证据与人工复核

${evidence.join("\n")}

人工复核应逐项检查：建议是否保留原方案优化目标；可满足场景的风险动作是否真正覆盖冲突；无法满足场景是否没有虚构坡道、电梯或替代场地；偏好接近场景是否同时给两组参与者可执行选择。若任一场景未通过，必须保留失败原始输出并说明限制，不得只报告重试后的成功。
`;
  fs.writeFileSync(reportPath, report);
  console.log(JSON.stringify({ passedCount: results.passedCount, results: "evaluation/results/adjustments-latest.json", report: "evaluation/adjustment-report.md" }));
  if (results.passedCount !== runs.length) process.exitCode = 1;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
