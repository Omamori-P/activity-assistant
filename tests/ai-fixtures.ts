import type { Brief, PlanDraft } from "@/server/schemas";

export function validPlansPayload(brief: Brief) {
  const plans: PlanDraft[] = [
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
      tasks: [{ title: "打印任务纸", owner: "组织者 A", deadline: "活动前一天", deliverable: "30 份任务纸" }],
      risks: [{ trigger: "参与者不愿意开口", action: "先两人交流再自愿分享", owner: "主持人" }],
      opportunityCost: { benefit: "成本最低，物料简单", sacrifice: "互动深度和气氛较弱" },
      needsVerification: ["教室是否允许使用彩笔"],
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
      materials: ["任务卡", "贴纸", "无坚果零食拼盘"],
      tasks: [
        { title: "准备任务卡", owner: "组织者 A", deadline: "活动前一天", deliverable: "10 组任务卡" },
        { title: "确认无坚果零食", owner: "组织者 B", deadline: "活动前一天", deliverable: "采购清单" },
      ],
      risks: [{ trigger: "换组时现场混乱", action: "使用口令并安排两名引导员", owner: "组织者 B" }],
      opportunityCost: { benefit: "参与度和合作感更强", sacrifice: "预算与准备时间更高" },
      needsVerification: ["教室桌椅是否方便移动", "零食供应商是否可证明无坚果"],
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
      opportunityCost: { benefit: "准备最快、执行最稳", sacrifice: "自由互动和 spontaneity 较低" },
      needsVerification: ["教室是否有可用计时设备"],
    },
  ];

  if (brief.budget < 100) {
    plans[1].budgetItems = [{ category: "物料", name: "任务卡", quantity: 1, unitPrice: brief.budget }];
  }
  return { plans };
}

export function validReviewPayload() {
  return {
    summary: "方案整体可执行，但需先处理安全与预算阻断项。",
    issues: [
      {
        perspective: "场地与安全",
        description: "现场缺少紧急联系人确认",
        severity: "P0",
        rationale: "简报未提供紧急联系人，场地安全信息需要人工核实。",
        recommendation: "活动前确认场地紧急联系人并填入执行包。",
        blocking: true,
        needsVerification: true,
        status: "open",
        resolutionNote: "",
      },
      {
        perspective: "预算",
        description: "零食预算可能随采购数量上升",
        severity: "P1",
        rationale: "当前预算按 30 人估算，未包含价格波动。",
        recommendation: "设置采购上限并保留预备金。",
        blocking: true,
        needsVerification: true,
        status: "open",
        resolutionNote: "",
      },
      {
        perspective: "参与者体验",
        description: "开场自我介绍可能让部分参与者紧张",
        severity: "P2",
        rationale: "方案未说明自愿分享规则。",
        recommendation: "改为两人互访后再自愿分享。",
        blocking: false,
        needsVerification: false,
        status: "open",
        resolutionNote: "",
      },
      {
        perspective: "执行难度",
        description: "轮换组队口令需要提前演练",
        severity: "P2",
        rationale: "主持人需要熟悉轮换节奏。",
        recommendation: "增加一次 10 分钟彩排。",
        blocking: false,
        needsVerification: false,
        status: "open",
        resolutionNote: "",
      },
    ],
  };
}

export function openAiResponse(content: string, requestId = "req-test") {
  return new Response(JSON.stringify({ id: requestId, choices: [{ message: { content } }] }), {
    status: 200,
    headers: { "content-type": "application/json", "x-request-id": requestId },
  });
}
