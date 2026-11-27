"use client";

import { useEffect, useState } from "react";
import type { PlanCoordination } from "@/server/coordination";
import type { PlanVersion } from "@/server/plan-versions";
import type { Plan } from "@/server/schemas";

interface PlanVersionPanelProps {
  organizerToken: string;
  plans: Plan[];
  revision: number;
  onPlanChanged: () => void;
}

interface VersionState {
  current: PlanVersion | null;
  history: PlanVersion[];
  coordination: PlanCoordination | null;
}

export function PlanVersionPanel({ organizerToken, plans, revision, onPlanChanged }: PlanVersionPanelProps) {
  const [state, setState] = useState<VersionState>({ current: null, history: [], coordination: null });
  const [draft, setDraft] = useState<Plan | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setDraft(null);
    setDetails("");
    fetch(`/api/activities/${organizerToken}/plan-version`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "方案版本读取失败");
        if (active) setState(body);
      })
      .catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [organizerToken, revision]);

  function startEdit(version: PlanVersion) {
    setDraft(structuredClone(version.plan));
    setDetails(JSON.stringify({
      suitableFor: version.plan.suitableFor,
      participationThreshold: version.plan.participationThreshold,
      budgetItems: version.plan.budgetItems,
      materials: version.plan.materials,
      tasks: version.plan.tasks,
      risks: version.plan.risks,
      opportunityCost: version.plan.opportunityCost,
      needsVerification: version.plan.needsVerification,
    }, null, 2));
    setError("");
  }

  async function select(kind: string) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/activities/${organizerToken}/plan-version`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "方案选择失败");
      const refreshed = await fetch(`/api/activities/${organizerToken}/plan-version`).then((result) => result.json());
      setState(refreshed);
      setDraft(null);
      onPlanChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "方案选择失败");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/activities/${organizerToken}/plan-version`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...draft, ...JSON.parse(details) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "方案保存失败");
      const refreshed = await fetch(`/api/activities/${organizerToken}/plan-version`).then((result) => result.json());
      setState(refreshed);
      setDraft(null);
      onPlanChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "方案保存失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="a-panel" id="plan-version">
      <div className="a-panel-head">
        <div>
          <p className="eyebrow">02.5 / Version lock</p>
          <h2>选定方案与版本</h2>
          <p>只有选中的方案可编辑；每次保存都会生成不可覆盖的新版本。</p>
        </div>
        {state.current ? <span className="pill blue">当前 v{state.current.version}</span> : null}
      </div>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      {!state.current ? (
        <div className="stack">
          <div className="empty-state">请从上方三个候选方案中选择一个，再继续评审。</div>
          <div className="button-row">
            {plans.map((plan) => <button className="secondary-button" key={plan.kind} type="button" onClick={() => select(plan.kind)} disabled={busy}>选择{plan.kind}</button>)}
          </div>
        </div>
      ) : (
        <div className="stack">
          <div className="link-box">
            <strong>{state.current.plan.name}</strong>
            <span className="muted">{state.current.sourceKind} · {new Date(state.current.createdAt).toLocaleString("zh-CN")}</span>
          </div>
          {draft ? (
            <div className="stack">
              <div className="form-grid">
                <div className="form-field"><label htmlFor="plan-name">方案名称</label><input id="plan-name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></div>
                <div className="form-field"><label htmlFor="plan-prep">准备小时数</label><input id="plan-prep" type="number" min="0.1" step="0.5" value={draft.prepHours} onChange={(event) => setDraft({ ...draft, prepHours: Number(event.target.value) })} /></div>
                <div className="form-field full"><label htmlFor="plan-theme">主题</label><input id="plan-theme" value={draft.theme} onChange={(event) => setDraft({ ...draft, theme: event.target.value })} /></div>
                <div className="form-field full"><label htmlFor="plan-flow">流程（每行一步）</label><textarea id="plan-flow" value={draft.flow.join("\n")} onChange={(event) => setDraft({ ...draft, flow: event.target.value.split("\n") })} /></div>
                <div className="form-field full"><label htmlFor="plan-details">预算、物料、分工与风险预案（JSON）</label><textarea id="plan-details" style={{ minHeight: 240 }} value={details} onChange={(event) => setDetails(event.target.value)} /><small>修改后会重新计算 10% 预备金，并校验总预算。硬约束需在风险预案 action 中明确写“已满足：限制原文”才会解除阻断。</small></div>
              </div>
              <div className="button-row"><button className="primary-button" type="button" onClick={save} disabled={busy}>保存为新版本</button><button className="secondary-button" type="button" onClick={() => setDraft(null)} disabled={busy}>取消</button></div>
            </div>
          ) : (
            <div className="button-row">
              <button className="secondary-button" type="button" onClick={() => startEdit(state.current!)}>编辑当前方案</button>
              {plans.filter((plan) => plan.kind !== state.current!.sourceKind).map((plan) => (
                <button className="secondary-button" key={plan.kind} type="button" onClick={() => select(plan.kind)} disabled={busy}>改选{plan.kind}</button>
              ))}
            </div>
          )}
      </div>
      )}
      {state.coordination ? (
        <div className="stack" style={{ marginTop: 18 }}>
          <span className={`pill ${state.coordination.blocking ? "red" : "green"}`}>{state.coordination.blocking ? "硬冲突阻断定稿" : "硬冲突已处理"}</span>
          <p className="tiny">{state.coordination.summary}</p>
          {state.coordination.hardConflicts.map((conflict) => <div className="a-conflict" key={conflict.responseId + conflict.type}><b>{conflict.type} · {conflict.addressed ? "方案已覆盖" : "尚未解决"}</b>{conflict.text}</div>)}
          {state.coordination.softConflicts.map((conflict) => <p className="tiny" key={conflict.dimension}><strong>{conflict.dimension}：</strong>{conflict.reason}；少数偏好 {conflict.minority}；{conflict.alternative}</p>)}
        </div>
      ) : null}
      {state.history.length ? (
        <details style={{ marginTop: 18 }}>
          <summary>版本历史（{state.history.length}）</summary>
          <div className="stack" style={{ marginTop: 12 }}>
            {[...state.history].reverse().map((version) => (
              <details key={version.id}>
                <summary>v{version.version} · {version.plan.name} · {new Date(version.createdAt).toLocaleString("zh-CN")}{version.id === state.current?.id ? " · 当前" : ""}</summary>
                <div className="stack" style={{ marginTop: 12 }}>
                  <p className="tiny"><strong>主题：</strong>{version.plan.theme}</p>
                  <p className="tiny"><strong>流程：</strong>{version.plan.flow.join("；")}</p>
                  <p className="tiny"><strong>预算：</strong>¥{version.plan.totalBudget}；准备 {version.plan.prepHours}h</p>
                  <p className="tiny"><strong>物料：</strong>{version.plan.materials.join("、")}</p>
                  <p className="tiny"><strong>分工：</strong>{version.plan.tasks.map((task) => `${task.title}（${task.owner}）`).join("；")}</p>
                  <p className="tiny"><strong>风险预案：</strong>{version.plan.risks.map((risk) => `${risk.trigger} → ${risk.action}`).join("；")}</p>
                </div>
              </details>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}
