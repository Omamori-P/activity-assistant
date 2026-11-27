import type { Brief, PlanDraft } from "@/server/schemas";

export const DEMO_MARKER = "synthetic-demo-v1";

export function demoBrief(date = new Date()): Brief {
  const eventDate = new Date(date);
  eventDate.setUTCDate(eventDate.getUTCDate() + 14);
  eventDate.setUTCHours(12, 0, 0, 0);
  const dateTime = eventDate.toISOString().slice(0, 16);
  return {
    name: "30 人班级破冰",
    dateTime,
    type: "破冰团建",
    goal: "让每个人至少和 3 位同学完成一次合作",
    participantCount: 30,
    budget: 300,
    durationHours: 2,
    venueType: "教室",
    preparationDays: 3,
    organizerCount: 3,
    candidateTimes: [dateTime, dateTime.slice(0, 11) + "20:00"],
    dietaryNeeds: "预置 1 份坚果过敏",
    accessibilityNeeds: "预置 1 份无障碍通道需求",
    unacceptableItems: "不需要饮酒",
    otherConstraints: `教学楼 204；${DEMO_MARKER}`,
  };
}

export const demoPlans: PlanDraft[] = [
  {
    kind: "省钱版",
    name: "一张纸的破冰",
    theme: "用纸笔和短对话降低破冰门槛",
    suitableFor: "预算紧、主持经验少的班级活动",
    flow: ["领取任务纸", "两人互访", "全班分享一个发现"],
    participationThreshold: "20 人即可，无需特殊物料",
    prepHours: 2.5,
    budgetItems: [
      { category: "物料", name: "任务纸与彩笔", quantity: 30, unitPrice: 1 },
      { category: "餐饮", name: "饮用水", quantity: 30, unitPrice: 2 },
    ],
    materials: ["任务纸", "彩笔", "饮用水"],
    tasks: [
      { title: "打印任务纸", owner: "组织者 A", deadline: "活动前一天", deliverable: "30 份任务纸" },
      { title: "布置互访座位", owner: "组织者 C", deadline: "活动前 30 分钟", deliverable: "两人交流区" },
    ],
    risks: [
      { trigger: "参与者不愿意开口", action: "先两人交流再自愿分享", owner: "主持人" },
      { trigger: "出现饮食或无障碍需求", action: "改为无食品任务并提供纸笔替代", owner: "组织者 B" },
    ],
    opportunityCost: { benefit: "总成本最低，物料简单", sacrifice: "互动深度和气氛较弱" },
    needsVerification: ["教室是否允许使用彩笔", "课桌椅是否方便两人互访"],
  },
  {
    kind: "高参与版",
    name: "三人成队",
    theme: "通过多轮换组让每个人都参与合作",
    suitableFor: "希望快速熟悉彼此的 30 人班级",
    flow: ["随机三人组队", "完成合作任务", "轮换组队", "分享收获"],
    participationThreshold: "20—40 人，需要 2 名主持协助",
    prepHours: 3.5,
    budgetItems: [
      { category: "物料", name: "任务卡与贴纸", quantity: 30, unitPrice: 3 },
      { category: "餐饮", name: "无坚果零食拼盘", quantity: 30, unitPrice: 4 },
      { category: "奖品", name: "小组纪念贴纸", quantity: 30, unitPrice: 2 },
    ],
    materials: ["任务卡", "贴纸", "无坚果零食拼盘", "无障碍通道标识"],
    tasks: [
      { title: "准备任务卡", owner: "组织者 A", deadline: "活动前一天", deliverable: "10 组任务卡" },
      { title: "确认无坚果零食", owner: "组织者 B", deadline: "活动前一天", deliverable: "采购清单与配料核对" },
      { title: "检查通道与座椅", owner: "组织者 C", deadline: "活动前 30 分钟", deliverable: "无障碍路线检查" },
    ],
    risks: [
      { trigger: "换组时现场混乱", action: "使用口令并安排两名引导员", owner: "组织者 B" },
      { trigger: "坚果过敏", action: "已满足：坚果过敏；只采购独立包装且核对配料表的无坚果零食", owner: "组织者 B" },
      { trigger: "不能接受饮酒", action: "已满足：不需要饮酒；全场不提供含酒精饮品", owner: "组织者 B" },
      { trigger: "无障碍通道需求", action: "已满足：需要无障碍通道；清空通道并安排低位任务桌", owner: "组织者 C" },
    ],
    opportunityCost: { benefit: "参与度、合作感和包容性更强", sacrifice: "预算与准备时间更高" },
    needsVerification: ["教室桌椅是否方便移动", "零食供应商是否可证明无坚果", "教学楼无障碍通道是否开放"],
  },
  {
    kind: "易执行版",
    name: "主持人口袋卡",
    theme: "用固定流程和口袋卡降低现场执行难度",
    suitableFor: "组织者经验少、准备时间紧的活动",
    flow: ["主持人开场", "按口袋卡完成三轮互动", "收尾总结"],
    participationThreshold: "20—50 人，1 名主持人即可",
    prepHours: 2,
    budgetItems: [
      { category: "物料", name: "口袋卡与计时器", quantity: 1, unitPrice: 40 },
      { category: "餐饮", name: "饮用水", quantity: 30, unitPrice: 1 },
    ],
    materials: ["口袋卡", "计时器", "饮用水"],
    tasks: [{ title: "熟悉口袋卡流程", owner: "主持人", deadline: "活动前一天", deliverable: "完成一次彩排" }],
    risks: [{ trigger: "流程超时", action: "跳过可选环节并保留收尾", owner: "主持人" }],
    opportunityCost: { benefit: "准备最快、执行最稳", sacrifice: "自由互动和自发协作较少" },
    needsVerification: ["教室是否有可用计时设备"],
  },
];

export const demoPreferences = [
  { availableTimes: [0], preferredForms: ["互动游戏", "分享交流"] },
  { availableTimes: [0], preferredForms: ["互动游戏"] },
  { availableTimes: [0], preferredForms: ["互动游戏"] },
  { availableTimes: [0], preferredForms: ["分享交流"] },
  { availableTimes: [0], preferredForms: ["互动游戏", "动手制作"] },
  { availableTimes: [1], preferredForms: ["分享交流"] },
  { availableTimes: [1], preferredForms: ["分享交流", "轻松聊天"] },
  { availableTimes: [1], preferredForms: ["动手制作"] },
] as const;

export function demoReviewPayload() {
  return {
    summary: "合成评审：预算与执行条件已处理，保留一项有说明的体验风险。",
    issues: [
      {
        perspective: "预算",
        description: "零食采购数量变化可能突破预算",
        severity: "P1",
        rationale: "30 人零食按估算单价计算，采购价格仍需核对。",
        recommendation: "设置 120 元采购上限并保留 27 元预备金。",
        blocking: true,
        needsVerification: true,
        status: "open",
        resolutionNote: "",
      },
      {
        perspective: "执行难度",
        description: "换组口令未经彩排可能造成现场等待",
        severity: "P1",
        rationale: "方案依赖两名引导员和统一口令。",
        recommendation: "活动前完成一次 10 分钟换组彩排。",
        blocking: true,
        needsVerification: false,
        status: "open",
        resolutionNote: "",
      },
      {
        perspective: "参与者体验",
        description: "轮换组队会让少数偏好动手制作的同学参与感下降",
        severity: "P2",
        rationale: "活动形式偏好接近，需给少数偏好替代角色。",
        recommendation: "设置材料员和记录员角色，允许同学自由选择。",
        blocking: false,
        needsVerification: false,
        status: "open",
        resolutionNote: "",
      },
      {
        perspective: "场地与安全",
        description: "教室通道与紧急联系人需要人工确认",
        severity: "P2",
        rationale: "简报未提供场地安全核实结果。",
        recommendation: "活动前检查通道、出口和紧急联系人。",
        blocking: false,
        needsVerification: true,
        status: "open",
        resolutionNote: "",
      },
    ],
  };
}
