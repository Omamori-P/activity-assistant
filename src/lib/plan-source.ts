export type PlanVersionSource = "candidate_selection" | "manual_edit" | "ai_preference_adjustment" | "final_pack_revision" | "legacy_unsupported";

const sourceLabels: Record<PlanVersionSource, string> = {
  candidate_selection: "候选方案选定",
  manual_edit: "手动编辑",
  ai_preference_adjustment: "AI 偏好调整",
  final_pack_revision: "执行包修订",
  legacy_unsupported: "旧实验版本（不支持）",
};

export function describePlanSource(source: PlanVersionSource): string {
  return sourceLabels[source];
}
