import type { Brief } from "@/server/schemas";

export interface AiGenerationResult {
  raw: string;
  prompt: string;
  requestId?: string;
}

export interface PlanAiClient {
  generatePlans(brief: Brief): Promise<AiGenerationResult>;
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
    "预算只使用物料、餐饮、场地、奖品、交通、预备金六类；预备金按非预备金小计的 10% 计算并包含在总价内。",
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

export class DeepSeekPlanAiClient implements PlanAiClient {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiKey?: string;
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

  async generatePlans(brief: Brief): Promise<AiGenerationResult> {
    if (!this.apiKey) throw new AiGenerationError("未配置 DEEPSEEK_API_KEY，无法调用 AI");

    const prompt = buildPlanPrompt(brief);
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
