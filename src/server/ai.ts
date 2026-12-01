import type { Brief, Plan } from "@/server/schemas";

export interface AiGenerationResult {
  raw: string;
  prompt: string;
  requestId?: string;
}

export interface PlanAiClient {
  generatePlans(brief: Brief): Promise<AiGenerationResult>;
}

export interface RedTeamAiClient {
  reviewPlan(input: { brief: Brief; plan: Plan; review: unknown }): Promise<AiGenerationResult>;
}

export interface PlanAdjustmentAiClient {
  adjustPlan(input: { brief: Brief; plan: Plan; preferences: unknown }): Promise<AiGenerationResult>;
}

export class AiGenerationError extends Error {
  constructor(
    message: string,
    public readonly rawResponse?: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = "AiGenerationError";
  }
}

interface DeepSeekOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  timeoutMs?: number;
  retries?: number;
}

const outputContract = {
  plans: [
    {
      kind: "省钱版",
      name: "方案名称",
      theme: "一句话主题",
      suitableFor: "适用场景",
      flow: ["流程步骤 1", "流程步骤 2"],
      participationThreshold: "参与门槛",
      prepHours: 2.5,
      budgetItems: [
        { category: "物料", name: "物品", quantity: 10, unitPrice: 2 },
        { category: "预备金", name: "预备金", quantity: 1, unitPrice: 2 },
      ],
      materials: ["物料 1"],
      tasks: [{ title: "任务", owner: "负责人", deadline: "完成时间", deliverable: "交付物" }],
      risks: [{ trigger: "触发条件", action: "应对动作", owner: "负责人" }],
      opportunityCost: { benefit: "额外成本换来的收益", sacrifice: "相对牺牲的优势" },
      needsVerification: ["需人工核实事项"],
    },
  ],
};

export function buildPlanPrompt(brief: Brief): string {
  return [
    "你是校园小型线下活动策划助手。请基于活动简报生成三个实质不同的方案。",
    "三个方案必须分别是省钱版、高参与版、易执行版，不能只换标题。",
    "预算只使用物料、餐饮、场地、奖品、交通、预备金六类；预备金按非预备金小计的 10% 计算并包含在总价内。每个方案加入预备金后的总价不得超过活动简报的总预算。",
    "所有价格都是估算；不得虚构真实场地可订、学校政策、联系人或精确价格，无法确认的事项放入 needsVerification。",
    "只返回 JSON，不要 Markdown。JSON 结构必须符合以下契约，plans 数组固定三项。",
    JSON.stringify(outputContract, null, 2),
    `活动简报：${JSON.stringify(brief)}`,
  ].join("\n\n");
}

function extractContent(payload: unknown): { content: string; requestId?: string } {
  if (!payload || typeof payload !== "object") throw new Error("AI 响应不是有效对象");
  const body = payload as {
    id?: string;
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const content = body.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new Error("AI 响应缺少文本内容");
  }
  return { content, requestId: body.id };
}

export function buildRedTeamPrompt(input: { brief: Brief; plan: Plan; review: unknown }): string {
  return [
    "你是校园活动红队评审员。只评审给定的具体方案版本，从参与者体验、预算、执行难度、场地与安全四个视角寻找风险与遗漏。",
    "每个视角至少提出一项问题。P0 表示安全、违法、隐私、歧视等必须阻断的风险，P1 表示预算超支、关键资源不足、流程不可执行等重要风险，P2 表示体验或执行优化类可接受风险。",
    "P0/P1 的 blocking 必须为 true，P2 必须为 false。所有问题初始 status 为 open、resolutionNote 为空。",
    "不得虚构场地可订、学校政策、联系人或精确价格；无法确认的外部事实必须标记 needsVerification 为 true，并在建议中写明需人工核实。",
    "所有面向用户的中文文本必须使用自然语言，禁止出现 JSON 字段名、变量名或参数名、代码表达式或反引号；例如不得写 prepHours、needsVerification、blocking=true，应写“准备时间 3.5 小时”“有三项外部事实需要人工核实”“该问题会阻断定稿”。",
    "只返回 JSON，不要 Markdown。结构契约：",
    JSON.stringify({
      summary: "总体结论",
      issues: [{
        perspective: "参与者体验",
        description: "具体风险",
        severity: "P2",
        rationale: "判断依据",
        recommendation: "可执行修改建议",
        blocking: false,
        needsVerification: false,
        status: "open",
        resolutionNote: "",
      }],
    }, null, 2),
    `活动简报：${JSON.stringify(input.brief)}`,
    `当前方案版本：${JSON.stringify(input.plan)}`,
    `偏好协调结论：${JSON.stringify(input.review)}`,
  ].join("\n\n");
}

export function buildPlanAdjustmentPrompt(input: { brief: Brief; plan: Plan; preferences: unknown }): string {
  return [
    "你是校园活动方案调整助手。请基于当前选定方案和偏好汇总提出一份完整调整建议，不得直接改变方案类型，也不得虚构外部事实。",
    "预算只使用物料、餐饮、场地、奖品、交通、预备金六类；预备金必须按非预备金小计的 10% 计算，含预备金总价不得超过活动预算。",
    "每条硬冲突都必须有一条 hardConflictLinks 关联到建议方案中的风险动作 id；无法满足时放入 unresolvedConstraints，且不得声称已解决。",
    "区分可执行安排与残余风险：采购前人工核验、使用安全替代品或取消相关环节都属于可满足安排，此时 unresolvedConstraints 必须为空；只有当前简报约束下不存在任何可执行安排时才列入 unresolvedConstraints。",
    "保留原方案优化目标，优先回应多数偏好，同时为偏好接近或少数偏好提供可执行替代安排。",
    "只返回 JSON，不要 Markdown。结构契约：",
    JSON.stringify({
      plan: outputContract.plans[0],
      changeSummary: "逐项说明改动及理由",
      unresolvedConstraints: [],
      hardConflictLinks: [{ conflictKey: "conflict-1", riskId: "风险动作 id" }],
    }, null, 2),
    `活动简报：${JSON.stringify(input.brief)}`,
    `当前方案：${JSON.stringify(input.plan)}`,
    `偏好汇总：${JSON.stringify(input.preferences)}`,
  ].join("\n\n");
}

abstract class DeepSeekJsonClient {
  protected readonly fetchImpl: typeof fetch;
  protected readonly baseUrl: string;
  protected readonly model: string;
  protected readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly retries: number;

  constructor(options: DeepSeekOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = (options.baseUrl ?? process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com").replace(/\/$/, "");
    this.model = options.model ?? process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
    this.apiKey = options.apiKey ?? process.env.DEEPSEEK_API_KEY;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.retries = options.retries ?? 1;
  }

  protected async request(prompt: string, options: { disableThinking?: boolean } = {}): Promise<AiGenerationResult> {
    let lastError: unknown;
    let lastRaw: string | undefined;
    let lastRequestId: string | undefined;

    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      try {
        const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({
            model: this.model,
            messages: [
              { role: "system", content: "你是严谨的校园活动策划助手，只输出符合契约的 JSON。" },
              { role: "user", content: prompt },
            ],
            response_format: { type: "json_object" },
            stream: false,
            ...(options.disableThinking ? { thinking: { type: "disabled" } } : {}),
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        const requestId = response.headers.get("x-request-id") ?? undefined;
        const responseText = await response.text();
        if (!response.ok) {
          throw new Error(`DeepSeek 请求失败（HTTP ${response.status}）`);
        }

        let payload: unknown;
        try {
          payload = JSON.parse(responseText);
        } catch {
          lastRaw = responseText;
          lastRequestId = requestId;
          throw new Error("DeepSeek 响应不是合法 JSON");
        }
        const { content, requestId: bodyRequestId } = extractContent(payload);
        lastRaw = content;
        lastRequestId = requestId ?? bodyRequestId;
        try {
          JSON.parse(content);
        } catch {
          throw new Error("AI 返回的内容不是合法 JSON");
        }
        return { raw: content, prompt, requestId: lastRequestId };
      } catch (error) {
        lastError = error;
      }
    }

    const message = lastError instanceof Error ? lastError.message : "AI 生成失败";
    throw new AiGenerationError(`AI 生成失败：${message}`, lastRaw, lastRequestId);
  }
}

export class DeepSeekPlanAiClient extends DeepSeekJsonClient implements PlanAiClient {
  async generatePlans(brief: Brief): Promise<AiGenerationResult> {
    if (!this.apiKey) throw new AiGenerationError("未配置 DEEPSEEK_API_KEY，无法调用 AI");
    return this.request(buildPlanPrompt(brief));
  }
}

export class DeepSeekRedTeamAiClient extends DeepSeekJsonClient implements RedTeamAiClient {
  constructor(options: DeepSeekOptions = {}) {
    super({ timeoutMs: 120_000, ...options });
  }

  async reviewPlan(input: { brief: Brief; plan: Plan; review: unknown }): Promise<AiGenerationResult> {
    if (!this.apiKey) throw new AiGenerationError("未配置 DEEPSEEK_API_KEY，无法调用 AI");
    return this.request(buildRedTeamPrompt(input), { disableThinking: true });
  }
}

export class DeepSeekPlanAdjustmentAiClient extends DeepSeekJsonClient implements PlanAdjustmentAiClient {
  async adjustPlan(input: { brief: Brief; plan: Plan; preferences: unknown }): Promise<AiGenerationResult> {
    if (!this.apiKey) throw new AiGenerationError("未配置 DEEPSEEK_API_KEY，无法调用 AI");
    return this.request(buildPlanAdjustmentPrompt(input));
  }
}
