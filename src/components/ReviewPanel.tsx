"use client";

import { useEffect, useState } from "react";
import type { PlanReview, ReviewIssue, ReviewReadiness } from "@/server/reviews";

interface ReviewPanelProps {
  organizerToken: string;
  planRevision: number;
  onReviewChanged: () => void;
}

interface ReviewState {
  review: PlanReview | null;
  latestReview: PlanReview | null;
  readiness: ReviewReadiness;
}

const severityOrder = { P0: 0, P1: 1, P2: 2 };
const statusLabels = { open: "待处理", resolved: "已解决", accepted_risk: "已接受风险" };

function IssueCard({ issue, organizerToken, onUpdated }: { issue: ReviewIssue; organizerToken: string; onUpdated: () => void }) {
  const [note, setNote] = useState(issue.resolutionNote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function update(status: ReviewIssue["status"]) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/activities/${organizerToken}/reviews/${issue.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status, note }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "问题状态更新失败");
      onUpdated();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "问题状态更新失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="review-issue">
      <div className="review-issue-head">
        <div><span className={`pill ${issue.severity === "P2" ? "yellow" : "red"}`}>{issue.severity}</span><span className="pill">{issue.perspective}</span><span className="pill">{statusLabels[issue.status]}</span></div>
        {issue.needsVerification ? <span className="pill orange">需人工核实</span> : null}
      </div>
      <h3>{issue.description}</h3>
      <p className="tiny"><strong>依据：</strong>{issue.rationale}</p>
      <p className="tiny"><strong>建议：</strong>{issue.recommendation}</p>
      {issue.status === "open" ? (
        <div className="stack">
          <div className="form-field"><label htmlFor={`note-${issue.id}`}>处理说明{issue.severity === "P2" ? "（接受风险时必填）" : ""}</label><textarea id={`note-${issue.id}`} value={note} onChange={(event) => setNote(event.target.value)} /></div>
          {error ? <div className="form-error" role="alert">{error}</div> : null}
          <div className="button-row"><button className="primary-button" type="button" disabled={busy} onClick={() => update("resolved")}>标记已解决</button>{issue.severity === "P2" ? <button className="secondary-button" type="button" disabled={busy} onClick={() => update("accepted_risk")}>接受风险</button> : null}</div>
        </div>
      ) : <p className="tiny muted">处理说明：{issue.resolutionNote || "无"}</p>}
    </article>
  );
}

export function ReviewPanel({ organizerToken, planRevision, onReviewChanged }: ReviewPanelProps) {
  const [state, setState] = useState<ReviewState | null>(null);
  const [severity, setSeverity] = useState("all");
  const [status, setStatus] = useState("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    const response = await fetch(`/api/activities/${organizerToken}/reviews`);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "评审读取失败");
    setState(body);
  }

  useEffect(() => {
    let active = true;
    fetch(`/api/activities/${organizerToken}/reviews`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "评审读取失败");
        if (active) setState(body);
      })
      .catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [organizerToken, planRevision]);

  async function generate() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/activities/${organizerToken}/reviews`, { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "红队评审失败");
      setState(body);
      onReviewChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "红队评审失败");
    } finally {
      setBusy(false);
    }
  }

  const issues = state?.review?.issues
    .filter((issue) => severity === "all" || issue.severity === severity)
    .filter((issue) => status === "all" || issue.status === status)
    .sort((left, right) => severityOrder[left.severity] - severityOrder[right.severity]) ?? [];

  return (
    <section className="a-panel" id="review">
      <div className="a-panel-head">
        <div><p className="eyebrow">04 / Red team</p><h2>红队评审</h2><p>评审绑定当前方案版本；修改方案后旧评审自动失效。</p></div>
        <button className="primary-button" type="button" onClick={generate} disabled={busy}>{busy ? "评审中…" : state?.review ? "重新评审" : "生成红队评审"}</button>
      </div>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      {!state?.review ? (
        <div className="empty-state">{state?.latestReview && !state.latestReview.valid ? "方案已修改，旧评审失效。请对当前版本重新评审。" : "选择方案后，从四个视角检查风险与遗漏。"}</div>
      ) : (
        <div className="stack">
          <div className="link-box"><strong>{state.review.summary}</strong><span className="muted">绑定方案 {state.review.planVersionId.slice(0, 8)}</span></div>
          <div className={`form-success ${state.readiness.canFinalize ? "" : "form-error"}`}>{state.readiness.canFinalize ? "当前版本已满足定稿条件。" : `定稿阻断：${state.readiness.blockers.join("；")}`}</div>
          <div className="form-grid">
            <div className="form-field"><label htmlFor="severity-filter">严重等级</label><select id="severity-filter" value={severity} onChange={(event) => setSeverity(event.target.value)}><option value="all">全部</option><option>P0</option><option>P1</option><option>P2</option></select></div>
            <div className="form-field"><label htmlFor="status-filter">处理状态</label><select id="status-filter" value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">全部</option><option value="open">待处理</option><option value="resolved">已解决</option><option value="accepted_risk">已接受风险</option></select></div>
          </div>
          {issues.map((issue) => <IssueCard key={issue.id} issue={issue} organizerToken={organizerToken} onUpdated={() => { void load(); onReviewChanged(); }} />)}
        </div>
      )}
    </section>
  );
}
