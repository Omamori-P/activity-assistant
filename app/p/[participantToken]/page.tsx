import Link from "next/link";
import { notFound } from "next/navigation";
import { ParticipantForm } from "@/components/ParticipantForm";
import { getActivityByParticipantToken } from "@/server/activities";
import { participantFormOptions } from "@/server/preferences";

export const dynamic = "force-dynamic";

export default async function ParticipantPage({ params }: { params: Promise<{ participantToken: string }> }) {
  const { participantToken } = await params;
  const activity = getActivityByParticipantToken(participantToken);
  if (!activity) notFound();
  const options = participantFormOptions(activity);

  return (
    <main style={{ width: "min(760px, calc(100% - 28px))", margin: "36px auto" }}>
      <Link href="/" className="tiny muted">← 返回首页</Link>
      {activity.isDemo ? <div style={{ marginTop: 12 }}><span className="synthetic">合成演示数据</span></div> : null}
      <section className="a-hero" style={{ marginTop: 16 }}>
        <p className="eyebrow">Anonymous preference / 匿名偏好</p>
        <h1>{activity.brief.name}</h1>
        <p>{activity.brief.goal}</p>
        <div className="a-facts">
          <div className="a-fact"><small>WHEN</small><strong>{activity.brief.dateTime.replace("T", " ")}</strong></div>
          <div className="a-fact"><small>WHERE</small><strong>{activity.brief.venueType}</strong></div>
          <div className="a-fact"><small>WHO</small><strong>{activity.brief.participantCount} 人</strong></div>
        </div>
      </section>
      <section className="a-panel">
        <div className="a-panel-head">
          <div>
            <p className="eyebrow">Your preference</p>
            <h2>告诉我们你更方便的方式</h2>
            <p>只收集活动安排所需信息，不要求姓名、学号或登录。</p>
          </div>
          <span className={`pill ${activity.preferencesOpen ? "green" : ""}`}>{activity.preferencesOpen ? "收集中" : "未开放"}</span>
        </div>
        <ParticipantForm
          participantToken={activity.participantToken}
          timeOptions={options.timeOptions}
          formOptions={options.formOptions}
          preferencesOpen={activity.preferencesOpen}
        />
      </section>
    </main>
  );
}
