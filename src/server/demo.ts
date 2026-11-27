import { buildPlanPrompt, buildRedTeamPrompt } from "@/server/ai";
import { createActivity, getActivityByOrganizerToken, markActivityAsDemo, setPreferencesOpen, type ActivityRecord } from "@/server/activities";
import { getDb } from "@/server/db";
import { demoBrief, demoPlans, demoPreferences, demoReviewPayload } from "@/server/demo-data";
import { finalizeActivity } from "@/server/final-pack";
import { generatePlansForActivity } from "@/server/plans";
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

export async function ensureDemoActivity(reset = false): Promise<{ activity: ActivityRecord; created: boolean }> {
  const existingToken = findDemoToken();
  const existing = existingToken ? getActivityByOrganizerToken(existingToken) : null;
  if (existing && !reset && existing.status === "finalized" && existing.finalPackId) {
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
  activity = getActivityByOrganizerToken(activity.organizerToken)!;
  setPreferencesOpen(activity.organizerToken, false);
  finalizeActivity(getActivityByOrganizerToken(activity.organizerToken)!);
  return { activity: getActivityByOrganizerToken(activity.organizerToken)!, created: true };
}
