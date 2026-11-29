"use client";

import { useEffect, useRef, useState } from "react";
import type { PlanCoordination } from "@/server/coordination";
import type { PlanVersion } from "@/server/plan-versions";
import type { PlanAdjustmentRecord } from "@/server/plan-adjustments";
import type { HardConflictLink, Plan } from "@/server/schemas";
import { PlanEditor } from "@/components/PlanEditor";
import { describePlanSource } from "@/lib/plan-source";

interface PlanVersionPanelProps {
  organizerToken: string;
  plans: Plan[];
  activityBudget: number;
  revision: number;
  onPlanChanged: () => void;
}

interface VersionState {
  current: PlanVersion | null;
  history: PlanVersion[];
  coordination: PlanCoordination | null;
}

interface AdjustmentState {
  canGenerate: boolean;
  disabledReason: string | null;
  latest: PlanAdjustmentRecord | null;
  history: PlanAdjustmentRecord[];
}

const emptyAdjustment: AdjustmentState = { canGenerate: false, disabledReason: "读取中…", latest: null, history: [] };
const preferenceStatusLabels: Record<PlanVersion["preferenceStatus"], string> = { current: "偏好依据有效", changed: "偏好已变化，需重新协调", not_coordinated: "尚未基于偏好协调" };
const adjustmentLabels: Record<PlanAdjustmentRecord["status"], string> = { pending: "待确认", adopted: "已采纳", discarded: "已丢弃", stale: "已过期" };

function withRiskIds(plan: Plan): Plan {
  return { ...plan, risks: plan.risks.map((risk) => ({ ...risk, id: risk.id ?? `risk-${crypto.randomUUID()}` })) };
}

interface PlanContentChange {
  label: string;
  before: string[];
  after: string[];
}

function planContentChanges(baseline: Plan, current: Plan): PlanContentChange[] {
  const changes: PlanContentChange[] = [];
  const compare = (label: string, before: string[], after: string[]) => {
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ label, before, after });
  };
  compare("主题", [baseline.theme], [current.theme]);
  compare("适用场景", [baseline.suitableFor], [current.suitableFor]);
  compare("参与门槛", [baseline.participationThreshold], [current.participationThreshold]);
  compare("活动流程", baseline.flow, current.flow);
  compare("预算明细", baseline.budgetItems.map((item) => `${item.category}｜${item.name}｜${item.quantity} × ¥${item.unitPrice}`), current.budgetItems.map((item) => `${item.category}｜${item.name}｜${item.quantity} × ¥${item.unitPrice}`));
  compare("物料清单", baseline.materials, current.materials);
  compare("分工任务", baseline.tasks.map((task) => `${task.title}｜${task.owner}｜${task.deadline}｜${task.deliverable}`), current.tasks.map((task) => `${task.title}｜${task.owner}｜${task.deadline}｜${task.deliverable}`));
  compare("换来", [baseline.opportunityCost.benefit], [current.opportunityCost.benefit]);
  compare("牺牲", [baseline.opportunityCost.sacrifice], [current.opportunityCost.sacrifice]);
  compare("需人工核实", baseline.needsVerification, current.needsVerification);
  return changes;
}

export function PlanVersionPanel({ organizerToken, plans, activityBudget, revision, onPlanChanged }: PlanVersionPanelProps) {
  const [state, setState] = useState<VersionState>({ current: null, history: [], coordination: null });
  const [adjustment, setAdjustment] = useState<AdjustmentState>(emptyAdjustment);
  const [draft, setDraft] = useState<Plan | null>(null);
  const [links, setLinks] = useState<HardConflictLink[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refreshSequence = useRef(0);

  async function readJson(response: Response) {
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "请求失败");
    return body;
  }

  async function refresh() {
    const sequence = ++refreshSequence.current;
    const [versionBody, adjustmentBody] = await Promise.all([
      fetch(`/api/activities/${organizerToken}/plan-version`).then(readJson),
      fetch(`/api/activities/${organizerToken}/plan-adjustment`).then(readJson),
    ]);
    if (sequence !== refreshSequence.current) return;
    setState(versionBody);
    setAdjustment(adjustmentBody);
  }

  useEffect(() => {
    const sequence = ++refreshSequence.current;
    let active = true;
    setDraft(null);
    setPreviewId(null);
    setError("");
    Promise.all([
      fetch(`/api/activities/${organizerToken}/plan-version`),
      fetch(`/api/activities/${organizerToken}/plan-adjustment`),
    ]).then(async ([versionResponse, adjustmentResponse]) => {
      const [versionBody, adjustmentBody] = await Promise.all([readJson(versionResponse), readJson(adjustmentResponse)]);
      if (active && sequence === refreshSequence.current) { setState(versionBody); setAdjustment(adjustmentBody); }
    }).catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [organizerToken, revision]);

  function startEdit(version: PlanVersion) {
    setPreviewId(null);
    setDraft(withRiskIds(structuredClone(version.plan)));
    setLinks(structuredClone(version.hardConflictLinks));
    setError("");
  }

  function startPreview(record: PlanAdjustmentRecord) {
    setDraft(withRiskIds(structuredClone(record.suggestion.plan)));
    setLinks(structuredClone(record.suggestion.hardConflictLinks));
    setPreviewId(record.id);
    setError("");
  }

  async function select(kind: string) {
    setBusy(true);
    setError("");
    try {
      await readJson(await fetch(`/api/activities/${organizerToken}/plan-version`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind }) }));
      setDraft(null);
      await refresh();
      onPlanChanged();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "方案选择失败"); }
    finally { setBusy(false); }
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      if (previewId) {
        await readJson(await fetch(`/api/activities/${organizerToken}/plan-adjustment`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ adjustmentId: previewId, plan: draft, hardConflictLinks: links }) }));
      } else {
        await readJson(await fetch(`/api/activities/${organizerToken}/plan-version`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan: draft, hardConflictLinks: links }) }));
      }
      setDraft(null);
      setPreviewId(null);
      await refresh();
      onPlanChanged();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "方案保存失败"); }
    finally { setBusy(false); }
  }

  async function generate() {
    setBusy(true);
    setError("");
    try {
      await readJson(await fetch(`/api/activities/${organizerToken}/plan-adjustment`, { method: "POST" }));
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "AI 调整建议生成失败"); }
    finally { setBusy(false); }
  }

  async function discard() {
    if (!adjustment.latest) return;
    setBusy(true);
    setError("");
    try {
      await readJson(await fetch(`/api/activities/${organizerToken}/plan-adjustment`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ adjustmentId: adjustment.latest.id }) }));
      setDraft(null);
      setPreviewId(null);
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "建议丢弃失败"); }
    finally { setBusy(false); }
  }

  function changePlan(plan: Plan) {
    const riskIds = new Set(plan.risks.map((risk) => risk.id));
    setLinks(links.filter((link) => riskIds.has(link.riskId)));
    setDraft(plan);
  }

  const preview = adjustment.latest;
  const originalSnapshot = state.current?.preferenceSnapshot;
  const original = plans.find((plan) => plan.kind === state.current?.sourceKind);
  const parent = state.history.find((version) => version.id === state.current?.parentVersionId);
  const baseline: Plan | undefined = parent?.plan ?? original;
  const lowestCost = plans.length ? plans.reduce((best, plan) => plan.totalBudget < best.totalBudget ? plan : best) : null;
  const shortestPrep = plans.length ? plans.reduce((best, plan) => plan.prepHours < best.prepHours ? plan : best) : null;
  const addedRisks = baseline ? state.current?.plan.risks.filter((risk) => !baseline.risks.some((candidate) => candidate.trigger === risk.trigger && candidate.action === risk.action)) ?? [] : [];
  const removedRisks = baseline ? baseline.risks.filter((risk) => !state.current?.plan.risks.some((candidate) => candidate.trigger === risk.trigger && candidate.action === risk.action)) ?? [] : [];
  const contentChanges = baseline && state.current ? planContentChanges(baseline, state.current.plan) : [];

  return (
    <section className="a-panel" id="plan-version">
      <div className="a-panel-head"><div><p className="eyebrow">02.5 / Version lock</p><h2>选定方案与版本</h2><p>每次保存都生成不可覆盖的新版本；AI 建议不会直接改写当前方案。</p></div>{state.current ? <span className="pill blue">当前 v{state.current.version}</span> : null}</div>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      {!state.current ? (
        <div className="stack"><div className="empty-state">请从上方三个候选方案中选择一个，再继续评审。</div><div className="button-row">{plans.map((plan) => <button className="secondary-button" key={plan.kind} type="button" onClick={() => select(plan.kind)} disabled={busy}>选择{plan.kind}</button>)}</div></div>
      ) : (
        <div className="stack">
          <div className="version-overview">
            <div className="link-box"><strong>{state.current.plan.name}</strong><span className="muted">{state.current.sourceKind} · {describePlanSource(state.current.sourceType)} · {new Date(state.current.createdAt).toLocaleString("zh-CN")}</span></div>
            <div><span className={`pill ${state.current.preferenceStatus === "current" ? "green" : "amber"}`}>{preferenceStatusLabels[state.current.preferenceStatus]}</span>{originalSnapshot ? <p className="tiny">偏好快照 #{originalSnapshot.id.slice(0, 8)} · {originalSnapshot.total} 份回答 · {new Date(originalSnapshot.createdAt).toLocaleString("zh-CN")}</p> : null}</div>
          </div>
          {draft ? (
            <div className="editor-preview-head"><div><p className="eyebrow">{previewId ? "AI suggestion preview" : "Structured editor"}</p><h3>{previewId ? "编辑 AI 调整建议" : "编辑当前方案"}</h3>{previewId && adjustment.latest ? <p className="tiny">{adjustment.latest.suggestion.changeSummary}</p> : null}</div><span className="pill blue">保存后生成新版本</span></div>
          ) : null}
          {draft ? <PlanEditor draft={draft} activityBudget={activityBudget} baselinePlan={previewId ? state.current.plan : undefined} conflicts={state.coordination?.hardConflicts ?? []} links={links} onLinksChange={setLinks} onChange={changePlan} onSave={save} onCancel={() => { setDraft(null); setPreviewId(null); }} busy={busy} saveLabel={previewId ? "确认建议并生成新版本" : "保存为新版本"} /> : (
            <div className="stack">
              <div className="button-row"><button className="secondary-button" type="button" onClick={() => startEdit(state.current!)} disabled={busy}>编辑当前方案</button>{plans.filter((plan) => plan.kind !== state.current!.sourceKind).map((plan) => <button className="secondary-button" key={plan.kind} type="button" onClick={() => select(plan.kind)} disabled={busy}>改选{plan.kind}</button>)}</div>
              <div className="adjustment-box">
                <div className="a-panel-head"><div><p className="eyebrow">Preference-driven adjustment</p><h3>AI 偏好调整</h3><p>关闭偏好收集且有效回答不少于 3 份后可生成。建议可编辑、丢弃或重新生成。</p></div><button className="primary-button" type="button" onClick={generate} disabled={busy || !adjustment.canGenerate}>{busy ? "AI 处理中…" : preview ? "重新生成建议" : "生成调整建议"}</button></div>
                {adjustment.disabledReason ? <p className="tiny">{adjustment.disabledReason}</p> : null}
                {preview ? <div className="stack"><div className="link-box"><strong>待确认建议</strong><span>{new Date(preview.createdAt).toLocaleString("zh-CN")}</span><span className="muted">预览不会改动当前版本</span></div><p className="tiny">{preview.suggestion.changeSummary}</p><div className="button-row"><button className="primary-button" type="button" onClick={() => startPreview(preview)} disabled={busy}>预览并二次编辑</button><button className="secondary-button" type="button" onClick={discard} disabled={busy}>丢弃建议</button></div></div> : null}
              </div>
            </div>
          )}
        </div>
      )}
      {state.coordination ? <div className="stack" style={{ marginTop: 18 }}><span className={`pill ${state.coordination.blocking ? "red" : "green"}`}>{state.coordination.blocking ? "硬冲突阻断定稿" : "硬冲突已处理"}</span><p className="tiny">{state.coordination.summary}</p>{state.coordination.hardConflicts.map((conflict) => <div className={`a-conflict ${conflict.addressed ? "resolved" : ""}`} key={conflict.conflictId}><b>{conflict.type} · {conflict.addressed ? "方案已覆盖" : "尚未解决"}</b>#{conflict.responseId.slice(0, 8)} {conflict.text}</div>)}{state.coordination.softConflicts.map((conflict) => <p className="tiny" key={conflict.dimension}><strong>{conflict.dimension}：</strong>{conflict.reason}；少数偏好 {conflict.minority}；{conflict.alternative}</p>)}</div> : null}
      {baseline && state.current ? <div className="baseline-box"><h3>调整版对比与机会成本</h3><p className="tiny">{parent ? `与父版本 v${parent.version} 对比。` : "当前为起点版本，与原候选方案对比。"}原三方案保持不变，全局最低成本为{lowestCost?.kind} ¥{lowestCost?.totalBudget}，最短准备为{shortestPrep?.kind} {shortestPrep?.prepHours}h。</p><div className="baseline-grid"><span>{parent ? "父版本预算" : "原方案预算"} <strong>¥{baseline.totalBudget}</strong></span><span>{parent ? "父版本准备" : "原方案准备"} <strong>{baseline.prepHours}h</strong></span><span>当前版本预算 <strong>¥{state.current.plan.totalBudget}</strong></span><span>当前版本准备 <strong>{state.current.plan.prepHours}h</strong></span></div><p className="tiny"><strong>相对变化：</strong>预算 {state.current.plan.totalBudget - baseline.totalBudget >= 0 ? "+" : ""}¥{Math.round((state.current.plan.totalBudget - baseline.totalBudget) * 100) / 100}；准备 {state.current.plan.prepHours - baseline.prepHours >= 0 ? "+" : ""}{Math.round((state.current.plan.prepHours - baseline.prepHours) * 10) / 10}h；流程 {baseline.flow.length} → {state.current.plan.flow.length} 步；分工 {baseline.tasks.length} → {state.current.plan.tasks.length} 项；风险 {baseline.risks.length} → {state.current.plan.risks.length} 项。</p>{contentChanges.length ? <details className="trace-box"><summary>文本内容变化（{contentChanges.length}）</summary><div className="content-diff">{contentChanges.map((change) => <section key={change.label}><strong>{change.label}</strong><div><p><span>调整前</span><pre>{change.before.length ? change.before.map((item, index) => `${index + 1}. ${item}`).join("\n") : "无"}</pre></p><p><span>调整后</span><pre>{change.after.length ? change.after.map((item, index) => `${index + 1}. ${item}`).join("\n") : "无"}</pre></p></div></section>)}</div></details> : null}{addedRisks.length || removedRisks.length ? <div className="stack"><p className="tiny"><strong>风险动作变化：</strong>{addedRisks.length ? `新增 ${addedRisks.map((risk) => risk.action).join("；")}` : "无新增"}{removedRisks.length ? `；移除 ${removedRisks.map((risk) => risk.action).join("；")}` : ""}</p></div> : null}<p className="tiny"><strong>当前版本换来：</strong>{state.current.plan.opportunityCost.benefit}；<strong>牺牲：</strong>{state.current.plan.opportunityCost.sacrifice}</p></div> : null}
      {state.current?.provenance.length ? <details className="trace-box"><summary>来源链与追溯</summary><ol>{state.current.provenance.map((item) => { const parentVersion = state.current?.provenance.find((candidate) => candidate.id === item.parentVersionId); return <li key={item.id}><strong>v{item.version} · {describePlanSource(item.sourceType)}</strong><span>{parentVersion ? `父版本 v${parentVersion.version}` : "起点"} · {new Date(item.createdAt).toLocaleString("zh-CN")}</span><span>{item.adjustmentId ? `调整建议 #${item.adjustmentId.slice(0, 8)}` : "无调整建议"}{item.preferenceSnapshotId ? ` · 偏好快照 #${item.preferenceSnapshotId.slice(0, 8)}` : ""}</span></li>; })}</ol></details> : null}
      {adjustment.history.length ? <details className="trace-box"><summary>调整建议记录（{adjustment.history.length}）</summary><div className="entry-list">{adjustment.history.map((record) => <div className="link-box" key={record.id}><strong>#{record.id.slice(0, 8)}</strong><span>{adjustmentLabels[record.status]}</span><span>{record.suggestion.changeSummary}</span><span className="muted">{new Date(record.createdAt).toLocaleString("zh-CN")}</span></div>)}</div></details> : null}
      {state.history.length ? <details className="trace-box"><summary>版本历史（{state.history.length}）</summary><div className="entry-list">{[...state.history].reverse().map((version) => <details key={version.id}><summary>v{version.version} · {version.plan.name} · {describePlanSource(version.sourceType)}{version.id === state.current?.id ? " · 当前" : ""}</summary><div className="stack" style={{ marginTop: 12 }}><p className="tiny"><strong>来源：</strong>{describePlanSource(version.sourceType)}{version.parentVersionId ? ` · 父版本 v${state.history.find((candidate) => candidate.id === version.parentVersionId)?.version ?? "未知"}` : " · 起点"} · {new Date(version.createdAt).toLocaleString("zh-CN")}</p><p className="tiny"><strong>偏好依据：</strong>{version.preferenceSnapshot ? `快照 #${version.preferenceSnapshot.id.slice(0, 8)} · ${version.preferenceSnapshot.total} 份回答 · 第 ${version.preferenceSnapshot.preferenceGeneration} 代 · ${new Date(version.preferenceSnapshot.createdAt).toLocaleString("zh-CN")}` : "尚未协调偏好"}</p><p className="tiny"><strong>主题：</strong>{version.plan.theme}</p><p className="tiny"><strong>流程：</strong>{version.plan.flow.join("；")}</p><p className="tiny"><strong>预算：</strong>¥{version.plan.totalBudget}；准备 {version.plan.prepHours}h</p><p className="tiny"><strong>物料：</strong>{version.plan.materials.join("、")}</p><p className="tiny"><strong>分工：</strong>{version.plan.tasks.map((task) => `${task.title}（${task.owner}）`).join("；")}</p><p className="tiny"><strong>风险预案：</strong>{version.plan.risks.map((risk) => `${risk.trigger} → ${risk.action}`).join("；")}</p></div></details>)}</div></details> : null}
    </section>
  );
}
