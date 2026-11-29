import { z } from "zod";

export const activityTypes = [
  "破冰团建",
  "讲座分享",
  "比赛竞赛",
  "志愿服务",
  "节庆主题活动",
] as const;

export const budgetCategories = [
  "物料",
  "餐饮",
  "场地",
  "奖品",
  "交通",
  "预备金",
] as const;

const dateTimeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "请选择活动日期与开始时间")
  .refine((value) => !Number.isNaN(Date.parse(value)), "活动日期与开始时间无效");

export const briefSchema = z.object({
  name: z.string().trim().min(1, "请填写活动名称").max(50, "活动名称不能超过 50 字"),
  dateTime: dateTimeSchema,
  type: z.enum(activityTypes, "请选择活动类型"),
  goal: z.string().trim().min(1, "请填写活动目标").max(500, "活动目标不能超过 500 字"),
  participantCount: z.coerce.number().int("参与人数必须是整数").min(20, "参与人数不能少于 20 人").max(100, "参与人数不能超过 100 人"),
  budget: z.coerce.number().positive("总预算必须大于 0").max(1000, "总预算不能超过 1000 元"),
  durationHours: z.coerce.number().positive("活动时长必须大于 0").max(24, "活动时长不能超过 24 小时"),
  venueType: z.string().trim().min(1, "请填写场地类型").max(100, "场地类型不能超过 100 字"),
  preparationDays: z.coerce.number().int("提前准备天数必须是整数").min(3, "至少提前 3 天准备").max(7, "最多提前 7 天准备"),
  organizerCount: z.coerce.number().int().min(1).max(20).optional(),
  candidateTimes: z.array(z.string().trim().min(1)).max(10).optional(),
  dietaryNeeds: z.string().trim().max(500).optional(),
  accessibilityNeeds: z.string().trim().max(500).optional(),
  unacceptableItems: z.string().trim().max(500).optional(),
  otherConstraints: z.string().trim().max(1000).optional(),
});

export type Brief = z.infer<typeof briefSchema>;

export const planKinds = ["省钱版", "高参与版", "易执行版"] as const;
export type PlanKind = (typeof planKinds)[number];

export const budgetItemSchema = z.object({
  category: z.enum(budgetCategories),
  name: z.string().trim().min(1),
  quantity: z.number().positive(),
  unitPrice: z.number().nonnegative(),
});

export const taskSchema = z.object({
  title: z.string().trim().min(1),
  owner: z.string().trim().min(1),
  deadline: z.string().trim().min(1),
  deliverable: z.string().trim().min(1),
});

export const riskPlanSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  trigger: z.string().trim().min(1),
  action: z.string().trim().min(1),
  owner: z.string().trim().min(1),
});

export const hardConflictLinkSchema = z.object({
  conflictId: z.string().trim().min(1).max(80),
  responseId: z.string().trim().min(1).max(64),
  riskId: z.string().trim().min(1).max(80),
});

export type HardConflictLink = z.infer<typeof hardConflictLinkSchema>;

export const planSchema = z.object({
  kind: z.enum(planKinds),
  name: z.string().trim().min(1).max(80),
  theme: z.string().trim().min(1).max(300),
  suitableFor: z.string().trim().min(1).max(300),
  flow: z.array(z.string().trim().min(1)).min(2).max(20),
  participationThreshold: z.string().trim().min(1).max(300),
  prepHours: z.number().positive().max(100),
  budgetItems: z.array(budgetItemSchema).min(1).max(50),
  materials: z.array(z.string().trim().min(1)).min(1).max(50),
  tasks: z.array(taskSchema).min(1).max(50),
  risks: z.array(riskPlanSchema).min(1).max(50),
  opportunityCost: z.object({
    benefit: z.string().trim().min(1).max(500),
    sacrifice: z.string().trim().min(1).max(500),
  }),
  needsVerification: z.array(z.string().trim().min(1)).max(50),
});

export const plansSchema = z.object({
  plans: z.array(planSchema).length(3, "必须返回三个方案"),
});

export type BudgetItem = z.infer<typeof budgetItemSchema>;
export type Plan = z.infer<typeof planSchema> & { totalBudget: number };
export type PlanDraft = z.infer<typeof planSchema>;

export const planVersionInputSchema = z.object({
  plan: planSchema,
  hardConflictLinks: z.array(hardConflictLinkSchema).max(200).default([]),
});

export const adjustmentSuggestionSchema = z.object({
  plan: planSchema,
  changeSummary: z.string().trim().min(1).max(2000),
  unresolvedConstraints: z.array(z.string().trim().min(1)).max(100),
  hardConflictLinks: z.array(z.object({
    conflictKey: z.string().trim().min(1).max(80),
    riskId: z.string().trim().min(1).max(80),
  })).max(200),
});

export type AdjustmentSuggestion = z.infer<typeof adjustmentSuggestionSchema>;

export const preferenceAnswersSchema = z.object({
  availableTimes: z.array(z.string().trim().min(1)).min(1, "请至少选择一个可参加时间").max(10),
  preferredForms: z.array(z.string().trim().min(1)).min(1, "请至少选择一个活动形式").max(10),
  dietaryRestrictions: z.string().trim().max(500).default(""),
  unacceptableItems: z.string().trim().max(500).default(""),
  accessibilityNeeds: z.string().trim().max(500).default(""),
  notes: z.string().trim().max(1000).default(""),
});

export type PreferenceAnswers = z.infer<typeof preferenceAnswersSchema>;

export const reviewPerspectives = ["参与者体验", "预算", "执行难度", "场地与安全"] as const;
export const reviewSeverities = ["P0", "P1", "P2"] as const;
export const reviewStatuses = ["open", "resolved", "accepted_risk"] as const;

export const reviewIssueSchema = z.object({
  perspective: z.enum(reviewPerspectives),
  description: z.string().trim().min(1).max(500),
  severity: z.enum(reviewSeverities),
  rationale: z.string().trim().min(1).max(1000),
  recommendation: z.string().trim().min(1).max(1000),
  blocking: z.boolean(),
  needsVerification: z.boolean(),
  status: z.enum(reviewStatuses),
  resolutionNote: z.string().trim().max(1000),
});

export const reviewSchema = z.object({
  summary: z.string().trim().min(1).max(2000),
  issues: z.array(reviewIssueSchema).min(1).max(50),
});

export const reviewIssueUpdateSchema = z.object({
  status: z.enum(reviewStatuses),
  note: z.string().trim().max(1000).default(""),
});

export type ReviewIssueInput = z.infer<typeof reviewIssueSchema>;
export type Review = z.infer<typeof reviewSchema>;
