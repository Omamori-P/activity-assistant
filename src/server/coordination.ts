import type { Plan } from "@/server/schemas";
import type { PreferenceSummary } from "@/server/preferences";
import type { HardConflictLink } from "@/server/schemas";

export interface PlanCoordination {
  blocking: boolean;
  hardConflicts: Array<{
    responseId: string;
    conflictId: string;
    type: string;
    text: string;
    addressed: boolean;
  }>;
  softConflicts: Array<{
    dimension: string;
    reason: string;
    majority: string;
    minority: string;
    alternative: string;
  }>;
  summary: string;
}

function majorityConclusion(preferences: PreferenceSummary): string {
  if (!preferences.sampleSufficient) return "样本不足，暂不形成多数结论";
  return preferences.dimensions
    .map((dimension) => `${dimension.label}：${dimension.majority ?? "未形成多数偏好"}`)
    .join("；");
}

export function coordinatePlan(
  plan: Plan,
  preferences: PreferenceSummary,
  hardConflictLinks: HardConflictLink[] = [],
): PlanCoordination {
  const riskIds = new Set(plan.risks.map((risk) => risk.id).filter((id): id is string => Boolean(id)));
  const hardConflicts = preferences.hardConflicts.map((conflict) => ({
    ...conflict,
    addressed: hardConflictLinks.some((link) => link.conflictId === conflict.conflictId && riskIds.has(link.riskId)),
  }));
  const softConflicts = preferences.dimensions
    .filter((dimension) => dimension.status === "偏好接近" || dimension.status === "无多数偏好")
    .map((dimension) => {
      const leading = dimension.majority ?? dimension.options[0]?.label ?? "未形成多数";
      const minority = dimension.options
        .filter((option) => option.label !== leading)
        .map((option) => `${option.label}（${option.count} 份）`)
        .join("、");
      return {
        dimension: dimension.label,
        reason: dimension.status === "偏好接近" ? "前两名占比差距不超过 10 个百分点" : "没有选项占比超过 50%",
        majority: dimension.majority ?? "未形成多数偏好",
        minority: minority || "无",
        alternative: dimension.key === "availableTimes"
          ? "为少数时间段提供录屏、资料或候补参与安排"
          : "为少数形式偏好设置替代角色或自由参与环节",
      };
    });
  const summary = [
    `多数偏好：${majorityConclusion(preferences)}`,
    `少数人被牺牲的部分：${softConflicts.map((item) => `${item.dimension}倾向${item.minority}`).join("；") || "无"}`,
    `替代安排：${softConflicts.map((item) => item.alternative).join("；") || "按当前方案执行"}`,
  ].join("；");
  return {
    blocking: hardConflicts.some((conflict) => !conflict.addressed),
    hardConflicts,
    softConflicts,
    summary,
  };
}
