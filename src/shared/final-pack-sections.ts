export const finalPackSectionTitles = {
  overview: "活动概览",
  finalPlan: "最终方案与流程",
  timeline: "时间轴",
  budget: "预算表",
  materials: "物料清单",
  tasks: "分工任务",
  preferenceCoordination: "偏好协调结果",
  redTeam: "红队问题与处理结果",
  checklist: "现场检查清单",
  notifications: "群通知与宣传文案",
} as const;

export type FinalPackSectionKey = keyof typeof finalPackSectionTitles;
