import { randomUUID } from "node:crypto";
import { describePlanSource } from "@/lib/plan-source";
import { getActivityById, type ActivityRecord } from "@/server/activities";
import { coordinatePlan, type PlanCoordination } from "@/server/coordination";
import { getDb, inTransaction } from "@/server/db";
import { HttpError } from "@/server/http";
import { appendPlanVersion, getCurrentPlanVersion, type PlanProvenance, type PlanVersion } from "@/server/plan-versions";
import { getPreferenceSummary } from "@/server/preferences";
import { invalidateActivityReviews } from "@/server/review-invalidation";
import { getCurrentReview, getReviewReadiness, type PlanReview, type ReviewReadiness } from "@/server/reviews";
import { finalPackSectionTitles } from "@/shared/final-pack-sections";
import type { Plan } from "@/server/schemas";

export { finalPackSectionTitles, type FinalPackSectionKey } from "@/shared/final-pack-sections";

export interface FinalPack {
  id: string;
  activityId: string;
  revision: number;
  createdAt: string;
  briefVersion: number;
  synthetic: boolean;
  planVersion: {
    id: string;
    version: number;
    sourceKind: PlanVersion["sourceKind"];
    sourceType: PlanVersion["sourceType"];
    createdAt: string;
  };
  review: {
    id: string;
    createdAt: string;
    summary: string;
    issues: PlanReview["issues"];
  };
  sections: {
    overview: {
      name: string;
      dateTime: string;
      type: string;
      goal: string;
      participantCount: number;
      venueType: string;
      preparationDays: number;
      organizerCount: number;
    };
    finalPlan: Plan;
    timeline: Array<{ startTime: string; endTime: string; minutes: number; step: string }>;
    budget: {
      activityBudget: number;
      planTotal: number;
      items: Plan["budgetItems"];
      estimate: true;
    };
    materials: string[];
    tasks: Plan["tasks"];
    preferenceCoordination: PlanCoordination & {
      provenance: PlanProvenance[];
      preferenceSnapshot: PlanVersion["preferenceSnapshot"];
    };
    redTeam: { summary: string; issues: PlanReview["issues"] };
    checklist: string[];
    notifications: { groupNotice: string; promoCopy: string };
  };
}

interface FinalPackRow {
  id: string;
  activity_id: string;
  revision: number;
  pack_json: string;
  created_at: string;
}

function mapFinalPack(row: FinalPackRow): FinalPack {
  const pack = JSON.parse(row.pack_json) as FinalPack;
  if (!Array.isArray(pack.sections?.preferenceCoordination?.provenance)) {
    throw new HttpError("旧实验执行包不支持读取，请重新生成活动", 409);
  }
  return pack;
}

function formatUtcMinutes(dateTime: string, minutes: number): string {
  const date = new Date(`${dateTime}:00Z`);
  date.setUTCMinutes(date.getUTCMinutes() + minutes);
  return date.toISOString().slice(0, 16).replace("T", " ");
}

function buildTimeline(activity: ActivityRecord, plan: Plan): FinalPack["sections"]["timeline"] {
  const totalMinutes = Math.round(activity.brief.durationHours * 60);
  const stepMinutes = Math.floor(totalMinutes / plan.flow.length);
  let cursor = 0;
  return plan.flow.map((step, index) => {
    const minutes = index === plan.flow.length - 1 ? totalMinutes - cursor : stepMinutes;
    const item = {
      startTime: formatUtcMinutes(activity.brief.dateTime, cursor),
      endTime: formatUtcMinutes(activity.brief.dateTime, cursor + minutes),
      minutes,
      step,
    };
    cursor += minutes;
    return item;
  });
}

function buildChecklist(plan: Plan): string[] {
  return [
    "确认场地预约、紧急联系人与安全出口",
    "按预算表完成采购并保留凭证",
    `按分工验收：${plan.tasks.map((task) => task.title).join("、")}`,
    "复核饮食、安全与无障碍硬约束",
    "活动前 30 分钟检查物料与设备",
    "按时间轴执行并记录现场变更",
    "活动结束后收集反馈并归档执行包",
  ];
}

function buildNotifications(activity: ActivityRecord, plan: Plan) {
  const when = activity.brief.dateTime.replace("T", " ");
  return {
    groupNotice: `【活动通知】${activity.brief.name}将于 ${when} 在${activity.brief.venueType}举行。活动主题：${plan.theme}。请按组织者指引准时参加；如有饮食、安全或无障碍需求，请及时联系组织者。`,
    promoCopy: `${activity.brief.name}｜${plan.theme}。${activity.brief.goal}。适合 ${activity.brief.participantCount} 人参与，${plan.participationThreshold}。时间：${when}；地点：${activity.brief.venueType}。欢迎报名，一起把想法变成一次好活动。`,
  };
}

export function getFinalPackById(packId: string): FinalPack | null {
  const row = getDb().prepare("SELECT * FROM final_packs WHERE id = ?").get(packId) as FinalPackRow | undefined;
  return row ? mapFinalPack(row) : null;
}

export function getCurrentFinalPack(activity: ActivityRecord): FinalPack | null {
  return activity.finalPackId ? getFinalPackById(activity.finalPackId) : null;
}

export function getFinalPackHistory(activity: ActivityRecord): FinalPack[] {
  const rows = getDb().prepare("SELECT * FROM final_packs WHERE activity_id = ? ORDER BY revision DESC").all(activity.id) as unknown as FinalPackRow[];
  return rows.map(mapFinalPack);
}

export function getFinalPackState(activity: ActivityRecord): {
  pack: FinalPack | null;
  history: FinalPack[];
  readiness: ReviewReadiness;
} {
  return {
    pack: getCurrentFinalPack(activity),
    history: getFinalPackHistory(activity),
    readiness: getReviewReadiness(activity),
  };
}

export function finalizeActivity(activity: ActivityRecord): { pack: FinalPack; activity: ActivityRecord; created: boolean } {
  if (activity.finalPackId) {
    const pack = getFinalPackById(activity.finalPackId);
    if (pack) return { pack, activity, created: false };
  }
  if (activity.status === "finalized") throw new HttpError("活动已定稿但执行包缺失", 409);

  const readiness = getReviewReadiness(activity);
  if (!readiness.canFinalize) throw new HttpError(`定稿阻断：${readiness.blockers.join("；")}`, 409);
  const version = getCurrentPlanVersion(activity);
  const review = getCurrentReview(activity);
  if (!version || !review) throw new HttpError("当前方案版本或红队评审不存在", 409);

  const preferenceSummary = getPreferenceSummary(activity.id);
  const coordination = coordinatePlan(version.plan, preferenceSummary, version.hardConflictLinks);
  const pack: FinalPack = {
    id: randomUUID(),
    activityId: activity.id,
    revision: 1,
    createdAt: new Date().toISOString(),
    briefVersion: activity.currentBriefVersion,
    synthetic: activity.isDemo,
    planVersion: {
      id: version.id,
      version: version.version,
      sourceKind: version.sourceKind,
      sourceType: version.sourceType,
      createdAt: version.createdAt,
    },
    review: {
      id: review.id,
      createdAt: review.createdAt,
      summary: review.summary,
      issues: review.issues,
    },
    sections: {
      overview: {
        name: activity.brief.name,
        dateTime: activity.brief.dateTime,
        type: activity.brief.type,
        goal: activity.brief.goal,
        participantCount: activity.brief.participantCount,
        venueType: activity.brief.venueType,
        preparationDays: activity.brief.preparationDays,
        organizerCount: activity.brief.organizerCount ?? 1,
      },
      finalPlan: version.plan,
      timeline: buildTimeline(activity, version.plan),
      budget: {
        activityBudget: activity.brief.budget,
        planTotal: version.plan.totalBudget,
        items: version.plan.budgetItems,
        estimate: true,
      },
      materials: version.plan.materials,
      tasks: version.plan.tasks,
      preferenceCoordination: { ...coordination, provenance: version.provenance, preferenceSnapshot: version.preferenceSnapshot },
      redTeam: { summary: review.summary, issues: review.issues },
      checklist: buildChecklist(version.plan),
      notifications: buildNotifications(activity, version.plan),
    },
  };

  inTransaction(() => {
    const revision = (getDb().prepare("SELECT MAX(revision) AS revision FROM final_packs WHERE activity_id = ?").get(activity.id) as { revision: number | null }).revision ?? 0;
    pack.revision = revision + 1;
    getDb().prepare(
      "INSERT INTO final_packs (id, activity_id, revision, plan_version_id, review_id, pack_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(pack.id, activity.id, pack.revision, version.id, review.id, JSON.stringify(pack), pack.createdAt);
    getDb().prepare(
      "UPDATE activities SET status = 'finalized', final_pack_id = ?, preferences_open = 0, updated_at = ? WHERE id = ?",
    ).run(pack.id, pack.createdAt, activity.id);
  });

  return { pack, activity: getActivityById(activity.id)!, created: true };
}

export function createFinalPackRevision(activity: ActivityRecord): { version: PlanVersion; activity: ActivityRecord } {
  if (activity.status !== "finalized" || !getCurrentFinalPack(activity)) {
    throw new HttpError("只有已定稿活动才能复制修订版", 409);
  }
  const current = getCurrentPlanVersion(activity);
  if (!current) throw new HttpError("当前方案版本不存在", 409);

  appendPlanVersion({ ...activity, status: "plan_selected", finalPackId: null }, {
    plan: structuredClone(current.plan),
    sourceType: "final_pack_revision",
    parentVersionId: current.id,
    preferenceSnapshotId: current.preferenceSnapshotId,
    adjustmentId: current.adjustmentId,
    hardConflictLinks: current.hardConflictLinks,
  });
  const version = getCurrentPlanVersion(getActivityById(activity.id)!)!;
  return { version, activity: getActivityById(activity.id)! };
}

function markdownCell(value: unknown): string {
  return String(value).replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

export function renderFinalPackMarkdown(pack: FinalPack): string {
  const { sections } = pack;
  const lines = [
    `# ${sections.overview.name} · 最终执行包`,
    "",
    `> 执行包修订 ${pack.revision}；锁定方案 v${pack.planVersion.version}；评审时间 ${pack.review.createdAt}；生成时间 ${pack.createdAt}`,
    "",
    ...(pack.synthetic ? ["> 合成演示数据", ""] : []),
    `## 1. ${finalPackSectionTitles.overview}`,
    "",
    `- 活动时间：${sections.overview.dateTime.replace("T", " ")}`,
    `- 活动类型：${sections.overview.type}`,
    `- 活动目标：${sections.overview.goal}`,
    `- 参与人数：${sections.overview.participantCount} 人`,
    `- 场地类型：${sections.overview.venueType}`,
    `- 准备周期：${sections.overview.preparationDays} 天；组织者：${sections.overview.organizerCount} 人`,
    "",
    `## 2. ${finalPackSectionTitles.finalPlan}`,
    "",
    `**${sections.finalPlan.name}**（${pack.planVersion.sourceKind} v${pack.planVersion.version}）`,
    "",
    sections.finalPlan.theme,
    "",
    ...sections.finalPlan.flow.map((step, index) => `${index + 1}. ${step}`),
    "",
    `## 3. ${finalPackSectionTitles.timeline}`,
    "",
    "| 时间 | 时长 | 环节 |",
    "| --- | ---: | --- |",
    ...sections.timeline.map((item) => `| ${item.startTime}—${item.endTime} | ${item.minutes} 分钟 | ${markdownCell(item.step)} |`),
    "",
    `## 4. ${finalPackSectionTitles.budget}`,
    "",
    `活动预算 ¥${sections.budget.activityBudget}；方案估算 ¥${sections.budget.planTotal}。`,
    "",
    "| 类别 | 项目 | 数量 | 单价 | 小计 |",
    "| --- | --- | ---: | ---: | ---: |",
    ...sections.budget.items.map((item) => `| ${markdownCell(item.category)} | ${markdownCell(item.name)} | ${item.quantity} | ¥${item.unitPrice} | ¥${Math.round(item.quantity * item.unitPrice * 100) / 100} |`),
    "",
    `## 5. ${finalPackSectionTitles.materials}`,
    "",
    ...sections.materials.map((item) => `- ${item}`),
    "",
    `## 6. ${finalPackSectionTitles.tasks}`,
    "",
    "| 任务 | 负责人 | 截止时间 | 交付物 |",
    "| --- | --- | --- | --- |",
    ...sections.tasks.map((task) => `| ${markdownCell(task.title)} | ${markdownCell(task.owner)} | ${markdownCell(task.deadline)} | ${markdownCell(task.deliverable)} |`),
    "",
    `## 7. ${finalPackSectionTitles.preferenceCoordination}`,
    "",
    sections.preferenceCoordination.summary,
    "",
    ...sections.preferenceCoordination.hardConflicts.map((conflict) => `- 硬冲突｜${conflict.type}｜${conflict.text}｜${conflict.addressed ? "方案已覆盖" : "未解决"}`),
    "",
    ...sections.preferenceCoordination.softConflicts.map((conflict) => `- 软冲突｜${conflict.dimension}｜${conflict.reason}｜少数偏好：${conflict.minority}｜替代安排：${conflict.alternative}`),
    "",
    "### 来源链与偏好快照依据",
    "",
    ...sections.preferenceCoordination.provenance.map((item) => {
      const parent = sections.preferenceCoordination.provenance.find((candidate) => candidate.id === item.parentVersionId);
      const source = describePlanSource(item.sourceType);
      return `- v${item.version}｜${source}｜${parent ? `父版本 v${parent.version}` : "起点"}｜${item.createdAt}${item.adjustmentId ? `｜调整建议 #${item.adjustmentId.slice(0, 8)}` : ""}${item.preferenceSnapshotId ? `｜偏好快照 #${item.preferenceSnapshotId.slice(0, 8)}` : ""}`;
    }),
    "",
    ...(sections.preferenceCoordination.preferenceSnapshot ? [
      `- 偏好快照：#${sections.preferenceCoordination.preferenceSnapshot.id.slice(0, 8)}｜${sections.preferenceCoordination.preferenceSnapshot.total} 份回答｜第 ${sections.preferenceCoordination.preferenceSnapshot.preferenceGeneration} 代｜生成于 ${sections.preferenceCoordination.preferenceSnapshot.createdAt}`,
      `- 内容校验：${sections.preferenceCoordination.preferenceSnapshot.contentHash}`,
    ] : ["- 当前版本尚无偏好快照依据"]),
    "",
    `## 8. ${finalPackSectionTitles.redTeam}`,
    "",
    sections.redTeam.summary,
    "",
    ...sections.redTeam.issues.map((issue) => `### ${issue.severity} · ${issue.description}\n\n- 视角：${issue.perspective}\n- 依据：${issue.rationale}\n- 建议：${issue.recommendation}\n- 状态：${issue.status}\n- 处理说明：${issue.resolutionNote || "无"}${issue.needsVerification ? "\n- 需人工核实" : ""}`),
    "",
    `## 9. ${finalPackSectionTitles.checklist}`,
    "",
    ...sections.checklist.map((item) => `- [ ] ${item}`),
    "",
    `## 10. ${finalPackSectionTitles.notifications}`,
    "",
    `### 群通知`,
    "",
    sections.notifications.groupNotice,
    "",
    `### 宣传文案`,
    "",
    sections.notifications.promoCopy,
    "",
  ];
  return lines.join("\n");
}
