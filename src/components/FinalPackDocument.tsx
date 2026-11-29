import type { FinalPack } from "@/server/final-pack";
import { finalPackSectionTitles } from "@/shared/final-pack-sections";
import { describePlanSource } from "@/lib/plan-source";

const statusLabels = { open: "待处理", resolved: "已解决", accepted_risk: "已接受风险" };

function Section({ id, index, title, children }: { id: keyof typeof finalPackSectionTitles; index: number; title: string; children: React.ReactNode }) {
  return (
    <section className="pack-section" id={id}>
      <p className="eyebrow">{String(index + 1).padStart(2, "0")} / Execution pack</p>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function FinalPackDocument({ pack }: { pack: FinalPack }) {
  const { sections } = pack;
  return (
    <article className="pack-document">
      <header className="pack-document-head">
        {pack.synthetic ? <span className="synthetic pack-synthetic">合成演示数据</span> : null}
        <p className="eyebrow">Locked execution pack</p>
        <h1>{sections.overview.name}</h1>
        <p>{sections.finalPlan.theme}</p>
        <div className="link-box">
          <span>执行包修订 {pack.revision}</span>
          <span>锁定方案 v{pack.planVersion.version}</span>
          <span>评审时间 {new Date(pack.review.createdAt).toLocaleString("zh-CN")}</span>
          <span>生成时间 {new Date(pack.createdAt).toLocaleString("zh-CN")}</span>
        </div>
      </header>

      <Section id="overview" index={0} title={finalPackSectionTitles.overview}>
        <dl className="detail-list">
          <div><dt>活动时间</dt><dd>{sections.overview.dateTime.replace("T", " ")}</dd></div>
          <div><dt>活动类型</dt><dd>{sections.overview.type}</dd></div>
          <div><dt>活动目标</dt><dd>{sections.overview.goal}</dd></div>
          <div><dt>参与人数</dt><dd>{sections.overview.participantCount} 人</dd></div>
          <div><dt>场地类型</dt><dd>{sections.overview.venueType}</dd></div>
          <div><dt>准备周期</dt><dd>{sections.overview.preparationDays} 天；组织者 {sections.overview.organizerCount} 人</dd></div>
        </dl>
      </Section>

      <Section id="finalPlan" index={1} title={finalPackSectionTitles.finalPlan}>
        <h3>{sections.finalPlan.name} · {pack.planVersion.sourceKind}</h3>
        <p>{sections.finalPlan.suitableFor}</p>
        <ol className="plan-flow">{sections.finalPlan.flow.map((step) => <li key={step}>{step}</li>)}</ol>
        <p className="tiny muted">参与门槛：{sections.finalPlan.participationThreshold}；需人工核实：{sections.finalPlan.needsVerification.join("；") || "无"}</p>
      </Section>

      <Section id="timeline" index={2} title={finalPackSectionTitles.timeline}>
        <div className="table-wrap"><table className="pack-table"><thead><tr><th>时间</th><th>时长</th><th>环节</th></tr></thead><tbody>{sections.timeline.map((item) => <tr key={`${item.startTime}-${item.step}`}><td>{item.startTime}—{item.endTime}</td><td>{item.minutes} 分钟</td><td>{item.step}</td></tr>)}</tbody></table></div>
      </Section>

      <Section id="budget" index={3} title={finalPackSectionTitles.budget}>
        <p>活动预算 ¥{sections.budget.activityBudget}；方案估算 ¥{sections.budget.planTotal}。</p>
        <div className="table-wrap"><table className="pack-table"><thead><tr><th>类别</th><th>项目</th><th>数量</th><th>单价</th><th>小计</th></tr></thead><tbody>{sections.budget.items.map((item) => <tr key={`${item.category}-${item.name}`}><td>{item.category}</td><td>{item.name}</td><td>{item.quantity}</td><td>¥{item.unitPrice}</td><td>¥{Math.round(item.quantity * item.unitPrice * 100) / 100}</td></tr>)}</tbody></table></div>
      </Section>

      <Section id="materials" index={4} title={finalPackSectionTitles.materials}>
        <ul className="plan-flow">{sections.materials.map((item) => <li key={item}>{item}</li>)}</ul>
      </Section>

      <Section id="tasks" index={5} title={finalPackSectionTitles.tasks}>
        <div className="table-wrap"><table className="pack-table"><thead><tr><th>任务</th><th>负责人</th><th>截止时间</th><th>交付物</th></tr></thead><tbody>{sections.tasks.map((task) => <tr key={task.title}><td>{task.title}</td><td>{task.owner}</td><td>{task.deadline}</td><td>{task.deliverable}</td></tr>)}</tbody></table></div>
      </Section>

      <Section id="preferenceCoordination" index={6} title={finalPackSectionTitles.preferenceCoordination}>
        <p>{sections.preferenceCoordination.summary}</p>
        {sections.preferenceCoordination.hardConflicts.map((conflict) => <div className="a-conflict" key={conflict.conflictId}><b>{conflict.type} · {conflict.addressed ? "方案已覆盖" : "未解决"}</b>{conflict.text}</div>)}
        {sections.preferenceCoordination.softConflicts.map((conflict) => <p className="tiny" key={conflict.dimension}><strong>{conflict.dimension}：</strong>{conflict.reason}；少数偏好 {conflict.minority}；{conflict.alternative}</p>)}
        <h3>来源链与偏好快照依据</h3>
        <ol className="pack-provenance">{sections.preferenceCoordination.provenance.map((item) => {
          const parent = sections.preferenceCoordination.provenance.find((candidate) => candidate.id === item.parentVersionId);
          return <li key={item.id}><strong>v{item.version} · {describePlanSource(item.sourceType)}</strong><span>{parent ? `父版本 v${parent.version}` : "起点"} · {new Date(item.createdAt).toLocaleString("zh-CN")}</span><span>{item.adjustmentId ? `调整建议 #${item.adjustmentId.slice(0, 8)}` : "无调整建议"}{item.preferenceSnapshotId ? ` · 偏好快照 #${item.preferenceSnapshotId.slice(0, 8)}` : ""}</span></li>;
        })}</ol>
        {sections.preferenceCoordination.preferenceSnapshot ? <div className="link-box"><strong>偏好快照 #{sections.preferenceCoordination.preferenceSnapshot.id.slice(0, 8)}</strong><span>{sections.preferenceCoordination.preferenceSnapshot.total} 份回答 · 第 {sections.preferenceCoordination.preferenceSnapshot.preferenceGeneration} 代 · {new Date(sections.preferenceCoordination.preferenceSnapshot.createdAt).toLocaleString("zh-CN")}</span><span className="muted">内容校验 {sections.preferenceCoordination.preferenceSnapshot.contentHash}</span></div> : <p className="tiny muted">当前版本尚无偏好快照依据。</p>}
      </Section>

      <Section id="redTeam" index={7} title={finalPackSectionTitles.redTeam}>
        <p>{sections.redTeam.summary}</p>
        <div className="stack">{sections.redTeam.issues.map((issue) => <article className="review-issue" key={issue.id}><div className="review-issue-head"><div><span className={`pill ${issue.severity === "P2" ? "yellow" : "red"}`}>{issue.severity}</span><span className="pill">{issue.perspective}</span><span className="pill">{statusLabels[issue.status]}</span></div>{issue.needsVerification ? <span className="pill orange">需人工核实</span> : null}</div><h3>{issue.description}</h3><p className="tiny"><strong>依据：</strong>{issue.rationale}</p><p className="tiny"><strong>建议：</strong>{issue.recommendation}</p><p className="tiny muted">处理说明：{issue.resolutionNote || "无"}</p></article>)}</div>
      </Section>

      <Section id="checklist" index={8} title={finalPackSectionTitles.checklist}>
        <div className="checkbox-grid">{sections.checklist.map((item) => <label key={item}><input type="checkbox" />{item}</label>)}</div>
      </Section>

      <Section id="notifications" index={9} title={finalPackSectionTitles.notifications}>
        <h3>群通知</h3><p>{sections.notifications.groupNotice}</p>
        <h3>宣传文案</h3><p>{sections.notifications.promoCopy}</p>
      </Section>
    </article>
  );
}
