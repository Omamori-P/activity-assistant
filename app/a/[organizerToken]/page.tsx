import { notFound } from "next/navigation";
import { OrganizerConsole } from "@/components/OrganizerConsole";
import { ConsoleShell } from "@/components/ConsoleShell";
import { getActivityByOrganizerToken } from "@/server/activities";
import { getLatestPlans } from "@/server/plans";
import { getPreferenceSummary } from "@/server/preferences";

export const dynamic = "force-dynamic";

const statusLabels = {
  draft: "草稿",
  plans_generated: "方案已生成",
  preferences_open: "偏好收集中",
  preferences_closed: "偏好收集已关闭",
  plan_selected: "方案已选",
  finalized: "已定稿",
} as const;

export default async function OrganizerPage({ params }: { params: Promise<{ organizerToken: string }> }) {
  const { organizerToken } = await params;
  const activity = getActivityByOrganizerToken(organizerToken);
  if (!activity) notFound();

  return (
    <ConsoleShell
      activeStep="brief"
      organizerToken={activity.organizerToken}
      eventName={activity.brief.name}
      statusLabel={statusLabels[activity.status]}
      synthetic={activity.isDemo}
    >
      <OrganizerConsole
        activity={activity}
        initialPlans={getLatestPlans(activity.id, activity.currentBriefVersion)}
        initialPreferenceSummary={getPreferenceSummary(activity.id)}
      />
    </ConsoleShell>
  );
}
