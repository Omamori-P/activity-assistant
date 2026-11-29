"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { BriefForm } from "@/components/BriefForm";
import { ActivityDangerZone } from "@/components/ActivityDangerZone";
import { AiRecordPanel } from "@/components/AiRecordPanel";
import { FinalPackPanel } from "@/components/FinalPackPanel";
import { PlanVersionPanel } from "@/components/PlanVersionPanel";
import { PlanDetailModal } from "@/components/PlanDetailModal";
import { PreferenceSignal } from "@/components/PreferenceSignal";
import { ReviewPanel } from "@/components/ReviewPanel";
import type { ActivityRecord } from "@/server/activities";
import { calculateOpportunityCost } from "@/server/opportunity-cost";
import type { PreferenceSummary } from "@/server/preferences";
import { planKinds, type Plan } from "@/server/schemas";

interface OrganizerConsoleProps {
  activity: ActivityRecord;
  initialPlans: Plan[];
  initialPreferenceSummary: PreferenceSummary;
}

function sortPlans(plans: Plan[]): Plan[] {
  return [...plans].sort((left, right) => planKinds.indexOf(left.kind) - planKinds.indexOf(right.kind));
}

export function OrganizerConsole({ activity, initialPlans, initialPreferenceSummary }: OrganizerConsoleProps) {
  const router = useRouter();
  const [plans, setPlans] = useState(() => sortPlans(initialPlans));
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [planRevision, setPlanRevision] = useState(0);
  const [packRevision, setPackRevision] = useState(0);
  const [detailPlan, setDetailPlan] = useState<Plan | null>(null);
  const opportunityCost = calculateOpportunityCost(plans);

  async function generatePlans() {
    setGenerating(true);
    setError("");
    try {
      const response = await fetch(`/api/activities/${activity.organizerToken}/plans`, { method: "POST" });
      const body = await response.json();
      if (!response.ok) {
        setError(body.error || "方案生成失败");
        return;
      }
      setPlans(sortPlans(body.plans));
      router.refresh();
    } catch {
      setError("网络请求失败，请稍后重试");
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="a-grid">
      <div>
        <section className="a-hero" id="brief">
          <p className="eyebrow">01 / Activity brief</p>
          <h1>{activity.brief.name}</h1>
          <p>{activity.brief.goal}</p>
          <div className="a-facts">
            <div className="a-fact"><small>WHEN</small><strong>{activity.brief.dateTime.replace("T", " ")}</strong></div>
            <div className="a-fact"><small>WHERE</small><strong>{activity.brief.venueType}</strong></div>
            <div className="a-fact"><small>WHO</small><strong>{activity.brief.participantCount} 人</strong></div>
            <div className="a-fact"><small>BUDGET</small><strong>¥{activity.brief.budget}</strong></div>
            <div className="a-fact"><small>PREP</small><strong>{activity.brief.preparationDays} 天</strong></div>
            <div className="a-fact"><small>VERSION</small><strong>简报 v{activity.currentBriefVersion}</strong></div>
          </div>
        </section>
        <section className="a-panel" id="edit-brief">
          <div className="a-panel-head">
            <div>
              <p className="eyebrow">Brief snapshot</p>
              <h2>活动简报</h2>
              <p>保存后生成新简报版本，旧方案会保留为历史。</p>
            </div>
          </div>
          <BriefForm organizerToken={activity.organizerToken} initialBrief={activity.brief} />
        </section>
        <section className="a-panel" id="plans">
          <div className="a-panel-head">
            <div>
              <p className="eyebrow">02 / Decision ledger</p>
              <h2>三种方案，三种代价</h2>
              <p>AI 生成后仍会经过结构、预算和差异性校验。</p>
            </div>
            <button className="primary-button" type="button" onClick={generatePlans} disabled={generating}>
              {generating ? "AI 生成中…" : plans.length ? "重新生成方案" : "生成三个方案"}
            </button>
          </div>
          {error ? <div className="form-error" role="alert">{error}</div> : null}
          {plans.length === 0 ? (
            <div className="empty-state">尚未生成方案。点击上方按钮调用 DeepSeek。</div>
          ) : (
            <div className="stack">
              <table className="a-plan-table">
                <thead>
                  <tr><th>方案</th><th>预算</th><th>准备</th><th>机会成本</th></tr>
                </thead>
                <tbody>
                  {opportunityCost?.rows.map((row) => (
                    <tr key={row.plan.kind}>
                      <td>
                        <span className="a-plan-name">{row.plan.name}</span>
                        <span className="a-plan-objective">{row.plan.kind} · {row.plan.theme}</span>
                      </td>
                      <td>
                        <span className="a-cost">估算 ¥{row.plan.totalBudget}</span>
                        <span className="a-delta">{row.isLowestCost ? "基线：最低成本" : `比最低多 ¥${row.budgetDelta}`}</span>
                      </td>
                      <td>
                        <strong>{row.plan.prepHours}h</strong>
                        <span className="a-delta">{row.isShortestPrep ? "基线：最短准备" : `比最短多 ${row.prepDelta}h`}</span>
                      </td>
                      <td>
                        <span className="tiny"><strong>换来：</strong>{row.benefit}</span>
                        <span className="a-delta"><strong>牺牲：</strong>{row.sacrifice}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="candidate-detail-buttons">
                {plans.map((plan) => <button className="secondary-button" key={plan.kind} type="button" onClick={() => setDetailPlan(plan)}>查看「{plan.name}」执行细节</button>)}
              </div>
            </div>
          )}
        </section>
        <PlanVersionPanel organizerToken={activity.organizerToken} plans={plans} activityBudget={activity.brief.budget} revision={planRevision} onPlanChanged={() => { setPlanRevision((value) => value + 1); setPackRevision((value) => value + 1); router.refresh(); }} />
        <ReviewPanel organizerToken={activity.organizerToken} planRevision={planRevision} onReviewChanged={() => setPackRevision((value) => value + 1)} />
        <AiRecordPanel organizerToken={activity.organizerToken} revision={planRevision} />
      </div>
      <aside className="a-aside">
        <section className="a-signal" id="preferences">
          <p className="eyebrow">03 / Preference signal</p>
          <h2>偏好协调</h2>
          <p>匿名回答只用于本次活动的偏好判断。</p>
          <PreferenceSignal activity={activity} initialSummary={initialPreferenceSummary} onPreferencesChanged={() => { setPlanRevision((value) => value + 1); setPackRevision((value) => value + 1); }} />
        </section>
        <ActivityDangerZone organizerToken={activity.organizerToken} />
        <FinalPackPanel organizerToken={activity.organizerToken} revision={packRevision} onRevisionCreated={() => setPlanRevision((value) => value + 1)} />
      </aside>
      {detailPlan ? <PlanDetailModal plan={detailPlan} onClose={() => setDetailPlan(null)} /> : null}
    </div>
  );
}
