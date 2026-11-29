"use client";

import { useMemo, useRef, useState } from "react";
import type { PlanCoordination } from "@/server/coordination";
import { budgetCategories, type HardConflictLink, type Plan } from "@/server/schemas";

interface PlanEditorProps {
  draft: Plan;
  activityBudget: number;
  baselinePlan?: Plan;
  conflicts: PlanCoordination["hardConflicts"];
  links: HardConflictLink[];
  onLinksChange: (links: HardConflictLink[]) => void;
  onChange: (plan: Plan) => void;
  onSave: () => void;
  onCancel: () => void;
  busy: boolean;
  saveLabel?: string;
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function moveItem<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (target < 0 || target >= items.length) return items;
  const copy = [...items];
  [copy[index], copy[target]] = [copy[target], copy[index]];
  return copy;
}

export function PlanEditor({ draft, activityBudget, baselinePlan, conflicts, links, onLinksChange, onChange, onSave, onCancel, busy, saveLabel = "保存为新版本" }: PlanEditorProps) {
  const [pendingLinks, setPendingLinks] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const costItems = draft.budgetItems.filter((item) => item.category !== "预备金");
  const subtotal = roundMoney(costItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0));
  const contingency = roundMoney(subtotal * 0.1);
  const totalBudget = roundMoney(subtotal + contingency);
  const errors = useMemo(() => {
    const result: Record<string, string> = {};
    if (!draft.name.trim()) result.name = "请填写方案名称";
    if (!draft.theme.trim()) result.theme = "请填写主题";
    if (!draft.suitableFor.trim()) result.suitableFor = "请填写适用场景";
    if (!draft.participationThreshold.trim()) result.participationThreshold = "请填写参与门槛";
    if (!(draft.prepHours > 0)) result.prepHours = "准备工时必须大于 0";
    if (draft.flow.length < 2 || draft.flow.some((step) => !step.trim())) result.flow = "至少保留两步有效流程";
    if (!costItems.length || costItems.some((item) => !item.name.trim() || !(item.quantity > 0) || item.unitPrice < 0)) result.budget = "请完整填写至少一项预算";
    if (totalBudget > activityBudget) result.budget = `总价 ¥${totalBudget} 超过活动预算 ¥${activityBudget}`;
    if (!draft.materials.length || draft.materials.some((item) => !item.trim())) result.materials = "至少保留一项有效物料";
    if (!draft.tasks.length || draft.tasks.some((item) => Object.values(item).some((value) => !String(value).trim()))) result.tasks = "请完整填写至少一项分工";
    if (!draft.risks.length || draft.risks.some((item) => !item.trigger.trim() || !item.action.trim() || !item.owner.trim())) result.risks = "请完整填写至少一项风险预案";
    if (!draft.opportunityCost.benefit.trim() || !draft.opportunityCost.sacrifice.trim()) result.opportunityCost = "请说明换来与牺牲";
    return result;
  }, [draft, costItems, totalBudget, activityBudget]);

  function updatePlan(patch: Partial<Plan>) {
    onChange({ ...draft, ...patch, totalBudget });
  }

  function fieldError(key: string) {
    return errors[key] ? <small className="field-error" role="alert">{errors[key]}</small> : null;
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const first = formRef.current?.querySelector<HTMLElement>("[aria-invalid='true']");
    first?.focus();
    first?.scrollIntoView({ block: "center", behavior: "smooth" });
    if (!Object.keys(errors).length) onSave();
  }

  return (
    <form ref={formRef} className="structured-plan-form" onSubmit={submit} noValidate>
      {baselinePlan ? (
        <div className="adjustment-compare" aria-label="调整前后对比">
          <div><span>预算</span><strong>¥{baselinePlan.totalBudget} → ¥{totalBudget}</strong><small className={totalBudget > baselinePlan.totalBudget ? "delta-up" : "delta-down"}>{totalBudget - baselinePlan.totalBudget >= 0 ? "+" : ""}¥{roundMoney(totalBudget - baselinePlan.totalBudget)}</small></div>
          <div><span>准备</span><strong>{baselinePlan.prepHours}h → {draft.prepHours}h</strong><small>{roundMoney(draft.prepHours - baselinePlan.prepHours)}h</small></div>
          <div><span>流程 / 分工 / 风险</span><strong>{baselinePlan.flow.length}/{baselinePlan.tasks.length}/{baselinePlan.risks.length} → {draft.flow.length}/{draft.tasks.length}/{draft.risks.length}</strong><small>关键内容变化</small></div>
        </div>
      ) : null}
      <fieldset className="editor-section"><legend>基本信息</legend><div className="form-grid">
        <div className="form-field"><label htmlFor="edit-plan-name">方案名称</label><input id="edit-plan-name" value={draft.name} aria-invalid={Boolean(errors.name)} onChange={(event) => updatePlan({ name: event.target.value })} />{fieldError("name")}</div>
        <div className="form-field"><label htmlFor="edit-plan-prep">准备工时（小时）</label><input id="edit-plan-prep" type="number" min="0.1" step="0.5" value={draft.prepHours} aria-invalid={Boolean(errors.prepHours)} onChange={(event) => updatePlan({ prepHours: Number(event.target.value) })} />{fieldError("prepHours")}</div>
        <div className="form-field full"><label htmlFor="edit-plan-theme">主题</label><input id="edit-plan-theme" value={draft.theme} aria-invalid={Boolean(errors.theme)} onChange={(event) => updatePlan({ theme: event.target.value })} />{fieldError("theme")}</div>
        <div className="form-field"><label htmlFor="edit-plan-suitable">适用场景</label><textarea id="edit-plan-suitable" value={draft.suitableFor} aria-invalid={Boolean(errors.suitableFor)} onChange={(event) => updatePlan({ suitableFor: event.target.value })} />{fieldError("suitableFor")}</div>
        <div className="form-field"><label htmlFor="edit-plan-threshold">参与门槛</label><textarea id="edit-plan-threshold" value={draft.participationThreshold} aria-invalid={Boolean(errors.participationThreshold)} onChange={(event) => updatePlan({ participationThreshold: event.target.value })} />{fieldError("participationThreshold")}</div>
      </div></fieldset>

      <fieldset className="editor-section"><legend>活动流程</legend><p className="field-help">按执行顺序排列；至少两步。</p><div className="entry-list">
        {draft.flow.map((step, index) => <div className="entry-row" key={index}><span className="entry-index">{index + 1}</span><input aria-label={`流程第 ${index + 1} 步`} value={step} aria-invalid={Boolean(errors.flow)} onChange={(event) => updatePlan({ flow: draft.flow.map((item, position) => position === index ? event.target.value : item) })} /><div className="entry-actions"><button type="button" onClick={() => updatePlan({ flow: moveItem(draft.flow, index, -1) })} disabled={index === 0} aria-label="上移流程">↑</button><button type="button" onClick={() => updatePlan({ flow: moveItem(draft.flow, index, 1) })} disabled={index === draft.flow.length - 1} aria-label="下移流程">↓</button><button type="button" onClick={() => updatePlan({ flow: draft.flow.filter((_, position) => position !== index) })} aria-label="删除流程">删除</button></div></div>)}
      </div><button className="secondary-button" type="button" onClick={() => updatePlan({ flow: [...draft.flow, "新步骤"] })}>添加流程步骤</button>{fieldError("flow")}</fieldset>

      <fieldset className="editor-section"><legend>预算</legend><p className="field-help">填写数量与估算单价；系统自动计算小计、10% 预备金和总价。</p><div className="budget-items">
        {costItems.map((item, index) => <div className="budget-item" key={index}>
          <select aria-label={`预算项 ${index + 1} 类别`} value={item.category} onChange={(event) => updatePlan({ budgetItems: costItems.map((candidate, position) => position === index ? { ...candidate, category: event.target.value as typeof candidate.category } : candidate) })}>{budgetCategories.filter((category) => category !== "预备金").map((category) => <option key={category}>{category}</option>)}</select>
          <input aria-label={`预算项 ${index + 1} 名称`} placeholder="项目名称" value={item.name} aria-invalid={Boolean(errors.budget)} onChange={(event) => updatePlan({ budgetItems: costItems.map((candidate, position) => position === index ? { ...candidate, name: event.target.value } : candidate) })} />
          <input aria-label={`预算项 ${index + 1} 数量`} type="number" min="0.1" step="1" value={item.quantity} aria-invalid={Boolean(errors.budget)} onChange={(event) => updatePlan({ budgetItems: costItems.map((candidate, position) => position === index ? { ...candidate, quantity: Number(event.target.value) } : candidate) })} />
          <input aria-label={`预算项 ${index + 1} 单价`} type="number" min="0" step="0.5" value={item.unitPrice} aria-invalid={Boolean(errors.budget)} onChange={(event) => updatePlan({ budgetItems: costItems.map((candidate, position) => position === index ? { ...candidate, unitPrice: Number(event.target.value) } : candidate) })} />
          <strong>¥{roundMoney(item.quantity * item.unitPrice)}</strong><button className="text-button danger" type="button" onClick={() => updatePlan({ budgetItems: costItems.filter((_, position) => position !== index) })}>删除</button>
        </div>)}
      </div><button className="secondary-button" type="button" onClick={() => updatePlan({ budgetItems: [...costItems, { category: "物料", name: "", quantity: 1, unitPrice: 0 }] })}>添加预算项</button>
        <div className="budget-summary"><span>非预备金小计 <strong>¥{subtotal}</strong></span><span>预备金（10%，只读）<strong>¥{contingency}</strong></span><span>总价（只读）<strong>¥{totalBudget}</strong></span></div>{fieldError("budget")}
      </fieldset>

      <fieldset className="editor-section"><legend>物料清单</legend><div className="entry-list">{draft.materials.map((item, index) => <div className="entry-row" key={index}><input aria-label={`物料 ${index + 1}`} value={item} aria-invalid={Boolean(errors.materials)} onChange={(event) => updatePlan({ materials: draft.materials.map((candidate, position) => position === index ? event.target.value : candidate) })} /><div className="entry-actions"><button type="button" onClick={() => updatePlan({ materials: moveItem(draft.materials, index, -1) })} disabled={index === 0}>↑</button><button type="button" onClick={() => updatePlan({ materials: moveItem(draft.materials, index, 1) })} disabled={index === draft.materials.length - 1}>↓</button><button type="button" onClick={() => updatePlan({ materials: draft.materials.filter((_, position) => position !== index) })}>删除</button></div></div>)}</div><button className="secondary-button" type="button" onClick={() => updatePlan({ materials: [...draft.materials, "新物料"] })}>添加物料</button>{fieldError("materials")}</fieldset>

      <fieldset className="editor-section"><legend>分工任务</legend><div className="entry-list">{draft.tasks.map((task, index) => <div className="object-entry" key={index}>
        {(["title", "owner", "deadline", "deliverable"] as const).map((key) => <input key={key} aria-label={`任务 ${index + 1} ${key}`} aria-invalid={Boolean(errors.tasks)} placeholder={{ title: "任务", owner: "负责人", deadline: "截止时间", deliverable: "交付物" }[key]} value={task[key]} onChange={(event) => updatePlan({ tasks: draft.tasks.map((candidate, position) => position === index ? { ...candidate, [key]: event.target.value } : candidate) })} />)}
        <div className="entry-actions"><button type="button" onClick={() => updatePlan({ tasks: moveItem(draft.tasks, index, -1) })} disabled={index === 0}>↑</button><button type="button" onClick={() => updatePlan({ tasks: moveItem(draft.tasks, index, 1) })} disabled={index === draft.tasks.length - 1}>↓</button><button type="button" onClick={() => updatePlan({ tasks: draft.tasks.filter((_, position) => position !== index) })}>删除</button></div>
      </div>)}</div><button className="secondary-button" type="button" onClick={() => updatePlan({ tasks: [...draft.tasks, { title: "新任务", owner: "", deadline: "", deliverable: "" }] })}>添加分工</button>{fieldError("tasks")}</fieldset>

      <fieldset className="editor-section"><legend>风险预案与硬冲突覆盖</legend><p className="field-help">风险动作是定稿时覆盖硬冲突的唯一依据。</p><div className="entry-list">{draft.risks.map((risk, index) => <div className="object-entry" key={risk.id ?? index}>
        <input aria-label={`风险 ${index + 1} 触发条件`} aria-invalid={Boolean(errors.risks)} placeholder="触发条件" value={risk.trigger} onChange={(event) => updatePlan({ risks: draft.risks.map((candidate, position) => position === index ? { ...candidate, trigger: event.target.value } : candidate) })} />
        <input aria-label={`风险 ${index + 1} 应对动作`} aria-invalid={Boolean(errors.risks)} placeholder="应对动作" value={risk.action} onChange={(event) => updatePlan({ risks: draft.risks.map((candidate, position) => position === index ? { ...candidate, action: event.target.value } : candidate) })} />
        <input aria-label={`风险 ${index + 1} 负责人`} aria-invalid={Boolean(errors.risks)} placeholder="负责人" value={risk.owner} onChange={(event) => updatePlan({ risks: draft.risks.map((candidate, position) => position === index ? { ...candidate, owner: event.target.value } : candidate) })} />
        <div className="entry-actions"><button type="button" onClick={() => updatePlan({ risks: moveItem(draft.risks, index, -1) })} disabled={index === 0}>↑</button><button type="button" onClick={() => updatePlan({ risks: moveItem(draft.risks, index, 1) })} disabled={index === draft.risks.length - 1}>↓</button><button type="button" onClick={() => { const id = risk.id; onLinksChange(links.filter((link) => link.riskId !== id)); updatePlan({ risks: draft.risks.filter((_, position) => position !== index) }); }}>删除</button></div>
      </div>)}</div><button className="secondary-button" type="button" onClick={() => updatePlan({ risks: [...draft.risks, { id: `risk-${crypto.randomUUID()}`, trigger: "", action: "", owner: "" }] })}>添加风险预案</button>{fieldError("risks")}
        <div className="conflict-editor">{conflicts.length ? conflicts.map((conflict) => {
          const confirmed = links.find((link) => link.conflictId === conflict.conflictId);
          const risk = draft.risks.find((candidate) => candidate.id === confirmed?.riskId);
          return <div className={`conflict-card ${confirmed ? "covered" : ""}`} key={conflict.conflictId}>
            <div><strong>{conflict.type} · {confirmed ? "已覆盖" : "未覆盖"}</strong><p>#{conflict.responseId.slice(0, 8)} {conflict.text}</p>{confirmed ? <small>关联动作：{risk?.action}</small> : null}</div>
            <div className="conflict-actions"><select aria-label={`${conflict.type}覆盖动作`} value={pendingLinks[conflict.conflictId] ?? confirmed?.riskId ?? ""} onChange={(event) => setPendingLinks({ ...pendingLinks, [conflict.conflictId]: event.target.value })}><option value="">选择风险动作</option>{draft.risks.map((candidate, index) => <option key={candidate.id ?? index} value={candidate.id ?? ""}>{candidate.action || `风险 ${index + 1}`}</option>)}</select><button className="secondary-button" type="button" disabled={!(pendingLinks[conflict.conflictId] ?? confirmed?.riskId)} onClick={() => { const riskId = pendingLinks[conflict.conflictId] ?? confirmed?.riskId; if (!riskId) return; onLinksChange([...links.filter((link) => link.conflictId !== conflict.conflictId), { conflictId: conflict.conflictId, responseId: conflict.responseId, riskId }]); setPendingLinks({}); }}>确认关联</button>{confirmed ? <button className="text-button danger" type="button" onClick={() => onLinksChange(links.filter((link) => link.conflictId !== conflict.conflictId))}>取消覆盖</button> : null}</div>
          </div>;
        }) : <p className="field-help">当前没有硬冲突。</p>}</div>
      </fieldset>

      <fieldset className="editor-section"><legend>机会成本</legend><div className="form-grid"><div className="form-field"><label htmlFor="edit-benefit">换来</label><textarea id="edit-benefit" aria-invalid={Boolean(errors.opportunityCost)} value={draft.opportunityCost.benefit} onChange={(event) => updatePlan({ opportunityCost: { ...draft.opportunityCost, benefit: event.target.value } })} /></div><div className="form-field"><label htmlFor="edit-sacrifice">牺牲</label><textarea id="edit-sacrifice" aria-invalid={Boolean(errors.opportunityCost)} value={draft.opportunityCost.sacrifice} onChange={(event) => updatePlan({ opportunityCost: { ...draft.opportunityCost, sacrifice: event.target.value } })} /></div></div>{fieldError("opportunityCost")}</fieldset>
      <fieldset className="editor-section"><legend>需人工核实</legend><div className="entry-list">{draft.needsVerification.map((item, index) => <div className="entry-row" key={index}><input aria-label={`核实事项 ${index + 1}`} value={item} onChange={(event) => updatePlan({ needsVerification: draft.needsVerification.map((candidate, position) => position === index ? event.target.value : candidate) })} /><div className="entry-actions"><button type="button" onClick={() => updatePlan({ needsVerification: moveItem(draft.needsVerification, index, -1) })} disabled={index === 0}>↑</button><button type="button" onClick={() => updatePlan({ needsVerification: moveItem(draft.needsVerification, index, 1) })} disabled={index === draft.needsVerification.length - 1}>↓</button><button type="button" onClick={() => updatePlan({ needsVerification: draft.needsVerification.filter((_, position) => position !== index) })}>删除</button></div></div>)}</div><button className="secondary-button" type="button" onClick={() => updatePlan({ needsVerification: [...draft.needsVerification, "待核实事项"] })}>添加核实事项</button></fieldset>
      {Object.keys(errors).length ? <div className="form-error" role="alert">请修正 {Object.keys(errors).length} 处字段后再保存。</div> : null}
      <div className="button-row"><button className="primary-button" type="submit" disabled={busy}>{busy ? "保存中…" : saveLabel}</button><button className="secondary-button" type="button" onClick={onCancel} disabled={busy}>取消</button></div>
    </form>
  );
}
