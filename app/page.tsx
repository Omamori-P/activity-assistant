import { ConsoleShell } from "@/components/ConsoleShell";
import { BriefForm } from "@/components/BriefForm";
import { DemoButton } from "@/components/DemoButton";

export default function HomePage() {
  return (
    <ConsoleShell activeStep="brief" eventName="新建一场活动" statusLabel="草稿">
      <div className="a-grid">
        <div>
          <section className="a-hero" id="brief">
            <p className="eyebrow">01 / Activity brief</p>
            <h1>先把约束写清楚，再让 AI 给方案。</h1>
            <p>填写九项必填信息，获得省钱版、高参与版和易执行版，并把偏好与风险留在同一条决策链上。</p>
            <div className="a-facts">
              <div className="a-fact"><small>SCOPE</small><strong>20—100 人</strong></div>
              <div className="a-fact"><small>BUDGET</small><strong>≤ ¥1000</strong></div>
              <div className="a-fact"><small>PREP</small><strong>3—7 天</strong></div>
            </div>
          </section>
          <section className="a-panel" id="create">
            <div className="a-panel-head">
              <div>
                <p className="eyebrow">Start here</p>
                <h2>创建活动简报</h2>
                <p>九项必填信息缺一不可；关键事实不会交给 AI 自行补全。</p>
              </div>
            </div>
            <BriefForm />
            <DemoButton />
          </section>
        </div>
        <aside className="a-aside">
          <section className="a-signal">
            <p className="eyebrow">Decision chain</p>
            <h2>一条链走完</h2>
            <p>简报 → 三方案 → 偏好协调 → 红队评审 → 执行包</p>
          </section>
          <section className="a-pack">
            <p className="eyebrow">Execution pack</p>
            <h2>最后带走十部分资料</h2>
            <p>方案、预算、分工、偏好协调和风险处理都会锁定在同一版本。</p>
            <ul className="a-pack-list">
              <li>活动概览</li><li>最终流程</li><li>时间轴</li><li>预算表</li><li>物料清单</li>
              <li>分工任务</li><li>偏好协调</li><li>红队结果</li><li>现场清单</li><li>群通知文案</li>
            </ul>
          </section>
        </aside>
      </div>
    </ConsoleShell>
  );
}
