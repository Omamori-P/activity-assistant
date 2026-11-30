import { buildPlanPrompt } from "@/server/ai";
import { createActivity, getActivityByOrganizerToken, markActivityAsDemo, setPreferencesOpen, type ActivityRecord } from "@/server/activities";
import { getDb } from "@/server/db";
import { demoBrief, demoPlans, demoPreferences } from "@/server/demo-data";
import { generatePlansForActivity } from "@/server/plans";
import { selectPlanVersion } from "@/server/plan-versions";
import { submitPreference } from "@/server/preferences";
import { deleteActivityData } from "@/server/retention";

function findDemoToken(): string | null {
  const activity = getDb().prepare(
    "SELECT organizer_token FROM activities WHERE is_demo = 1 ORDER BY created_at DESC LIMIT 1",
  ).get() as { organizer_token: string } | undefined;
  return activity?.organizer_token ?? null;
}

export async function ensureDemoActivity(): Promise<{ activity: ActivityRecord; created: true }> {
  const existingToken = findDemoToken();
  const existing = existingToken ? getActivityByOrganizerToken(existingToken) : null;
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
  setPreferencesOpen(activity.organizerToken, false);
  return { activity: getActivityByOrganizerToken(activity.organizerToken)!, created: true };
}
