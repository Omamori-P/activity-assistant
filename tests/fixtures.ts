import type { Brief } from "@/server/schemas";

export function validBrief(overrides: Partial<Brief> = {}): Brief {
  return {
    name: "30 人班级破冰",
    dateTime: "2026-12-03T19:00",
    type: "破冰团建",
    goal: "让每个人至少和 3 位同学完成一次合作",
    participantCount: 30,
    budget: 300,
    durationHours: 2,
    venueType: "教室",
    preparationDays: 3,
    organizerCount: 3,
    candidateTimes: ["2026-12-03T19:00", "2026-12-03T20:00"],
    dietaryNeeds: "预置 1 份坚果过敏",
    accessibilityNeeds: "",
    unacceptableItems: "不需要饮酒",
    otherConstraints: "教学楼 204",
    ...overrides,
  };
}
