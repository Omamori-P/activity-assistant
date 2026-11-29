import { buildPlanAdjustmentPrompt, buildPlanPrompt, buildRedTeamPrompt } from "@/server/ai";
import { createActivity, getActivityByOrganizerToken, markActivityAsDemo, setPreferencesOpen, type ActivityRecord } from "@/server/activities";
import { getDb } from "@/server/db";
import { demoBrief, demoPlans, demoPreferences, demoReviewPayload } from "@/server/demo-data";
import { finalizeActivity } from "@/server/final-pack";
import { generatePlansForActivity } from "@/server/plans";
import { confirmPlanAdjustment, generatePlanAdjustment } from "@/server/plan-adjustments";
import { selectPlanVersion } from "@/server/plan-versions";
import { submitPreference } from "@/server/preferences";
import { deleteActivityData } from "@/server/retention";
import { generateReviewForActivity, updateReviewIssue } from "@/server/reviews";

function findDemoToken(): string | null {
  const activity = getDb().prepare(
    "SELECT organizer_token FROM activities WHERE is_demo = 1 ORDER BY created_at DESC LIMIT 1",
  ).get() as { organizer_token: string } | undefined;
  return activity?.organizer_token ?? null;
}

async function resolveDemoReview(activity: ActivityRecord) {
  const review = await generateReviewForActivity(activity, {
    async reviewPlan(input) {
      return { raw: JSON.stringify(demoReviewPayload()), prompt: buildRedTeamPrompt(input) };
    },
  });
  for (const issue of review.issues) {
    const accepted = issue.severity === "P2" && issue.perspective === "参与者体验";
    updateReviewIssue(activity, issue.id, {
      status: accepted ? "accepted_risk" : "resolved",
      note: accepted
        ? "保留轮换环节，但设置材料员和记录员供少数偏好同学选择。"
        : issue.perspective === "预算"
          ? "采购上限设为 120 元，预备金保留 27 元，凭订单复核。"
          : issue.perspective === "执行难度"
            ? "两名引导员已完成 10 分钟换组彩排。"
            : "活动前已检查通道、出口并确认紧急联系人。",
    });
  }
}

export async function ensureDemoActivity(reset = false): Promise<{ activity: ActivityRecord; created: boolean }> {
  const existingToken = findDemoToken();
  const existing = existingToken ? getActivityByOrganizerToken(existingToken) : null;
  if (existing && !reset) {
    return { activity: existing, created: false };
  }
  if (existing) deleteActivityData(existing.id, "organizer");

  const brief = demoBrief();
  let activity = markActivityAsDemo(createActivity(brief).id);
  const plans = await generatePlansForActivity(activity, {
    async generatePlans(input) {
      return { raw: JSON.stringify({ plans: demoPlans }), prompt: buildPlanPrompt(input) };
    },
  });
  if (plans.length !== 3) throw new Error("合成演示方案生成失败");
  selectPlanVersion(activity, { kind: "高参与版" });
  activity = getActivityByOrganizerToken(activity.organizerToken)!;
  setPreferencesOpen(activity.organizerToken, true);
  demoPreferences.forEach((preference, index) => {
    submitPreference(activity.participantToken, `synthetic-demo-browser-${index}`, {
      availableTimes: [brief.candidateTimes![preference.availableTimes[0]]],
      preferredForms: [...preference.preferredForms],
      dietaryRestrictions: index === 0 ? "坚果过敏" : "",
      unacceptableItems: index === 6 ? "不需要饮酒" : "",
      accessibilityNeeds: index === 7 ? "需要无障碍通道" : "",
      notes: "合成演示回答，不代表真实参与者",
    });
  });
  activity = getActivityByOrganizerToken(activity.organizerToken)!;
  setPreferencesOpen(activity.organizerToken, false);
  activity = getActivityByOrganizerToken(activity.organizerToken)!;
  const adjustedPlan = structuredClone(demoPlans[1]);
  adjustedPlan.name = "三人成队·偏好调整版";
  adjustedPlan.prepHours = 3;
  adjustedPlan.flow = [...adjustedPlan.flow, "按偏好选择材料员或记录员角色"];
  adjustedPlan.budgetItems[1].quantity = 25;
  adjustedPlan.risks.push(
    { id: "risk-demo-diet", trigger: "坚果过敏", action: "只采购独立包装零食，逐份核对配料表并设置无坚果专区", owner: "组织者 B" },
    { id: "risk-demo-alcohol", trigger: "不接受饮酒", action: "采购清单只包含饮用水，现场不提供含酒精饮品", owner: "组织者 B" },
    { id: "risk-demo-access", trigger: "无障碍通行", action: "活动前清空通道，设置低位任务桌并安排引导员", owner: "组织者 C" },
  );
  const suggestionPayload = {
    plan: adjustedPlan,
    changeSummary: "按多数互动偏好保留轮换合作，补充少数偏好的可选角色；零食改为 25 份并显式覆盖三项硬冲突。",
    unresolvedConstraints: [],
    hardConflictLinks: [
      { conflictKey: "conflict-1", riskId: "risk-demo-diet" },
      { conflictKey: "conflict-2", riskId: "risk-demo-alcohol" },
      { conflictKey: "conflict-3", riskId: "risk-demo-access" },
    ],
  };
  const suggestion = await generatePlanAdjustment(activity, {
    async adjustPlan(input) {
      return { raw: JSON.stringify(suggestionPayload), prompt: buildPlanAdjustmentPrompt(input) };
    },
  });
  confirmPlanAdjustment(activity, {
    adjustmentId: suggestion.id,
    plan: { ...suggestion.suggestion.plan, theme: `${suggestion.suggestion.plan.theme}；组织者预览后保留并补充角色选择。` },
    hardConflictLinks: suggestion.suggestion.hardConflictLinks,
  });
  activity = getActivityByOrganizerToken(activity.organizerToken)!;
  await resolveDemoReview(activity);
  finalizeActivity(getActivityByOrganizerToken(activity.organizerToken)!);
  return { activity: getActivityByOrganizerToken(activity.organizerToken)!, created: true };
}
