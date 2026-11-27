"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { activityTypes, type Brief } from "@/server/schemas";

interface BriefFormProps {
  organizerToken?: string;
  initialBrief?: Brief;
}

function toInputValue(brief?: Brief) {
  return {
    name: brief?.name ?? "",
    dateTime: brief?.dateTime ?? "",
    type: brief?.type ?? "破冰团建",
    goal: brief?.goal ?? "",
    participantCount: brief?.participantCount ?? 30,
    budget: brief?.budget ?? 300,
    durationHours: brief?.durationHours ?? 2,
    venueType: brief?.venueType ?? "教室",
    preparationDays: brief?.preparationDays ?? 3,
    organizerCount: brief?.organizerCount ?? 3,
    candidateTimes: brief?.candidateTimes?.join("\n") ?? "",
    dietaryNeeds: brief?.dietaryNeeds ?? "",
    accessibilityNeeds: brief?.accessibilityNeeds ?? "",
    unacceptableItems: brief?.unacceptableItems ?? "",
    otherConstraints: brief?.otherConstraints ?? "",
  };
}

export function BriefForm({ organizerToken, initialBrief }: BriefFormProps) {
  const router = useRouter();
  const [values, setValues] = useState(() => toInputValue(initialBrief));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  function update<K extends keyof typeof values>(key: K, value: (typeof values)[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    const payload = {
      ...values,
      participantCount: Number(values.participantCount),
      budget: Number(values.budget),
      durationHours: Number(values.durationHours),
      preparationDays: Number(values.preparationDays),
      organizerCount: values.organizerCount ? Number(values.organizerCount) : undefined,
      candidateTimes: values.candidateTimes.split("\n").map((item) => item.trim()).filter(Boolean),
      dietaryNeeds: values.dietaryNeeds || undefined,
      accessibilityNeeds: values.accessibilityNeeds || undefined,
      unacceptableItems: values.unacceptableItems || undefined,
      otherConstraints: values.otherConstraints || undefined,
    };

    try {
      const response = await fetch(organizerToken ? `/api/activities/${organizerToken}/brief` : "/api/activities", {
        method: organizerToken ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json();
      if (!response.ok) {
        setError(body.error || "保存失败，请检查输入");
        return;
      }
      if (!organizerToken) {
        router.push(`/a/${body.organizerToken}`);
      } else {
        router.refresh();
      }
    } catch {
      setError("网络请求失败，请稍后重试");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      <div className="form-grid">
        <div className="form-field full">
          <label htmlFor="name">活动名称</label>
          <input id="name" value={values.name} onChange={(event) => update("name", event.target.value)} maxLength={50} required />
        </div>
        <div className="form-field">
          <label htmlFor="dateTime">活动日期与开始时间</label>
          <input id="dateTime" type="datetime-local" value={values.dateTime} onChange={(event) => update("dateTime", event.target.value)} required />
        </div>
        <div className="form-field">
          <label htmlFor="type">活动类型</label>
          <select id="type" value={values.type} onChange={(event) => update("type", event.target.value as Brief["type"])}>
            {activityTypes.map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
        </div>
        <div className="form-field full">
          <label htmlFor="goal">活动目标</label>
          <textarea id="goal" value={values.goal} onChange={(event) => update("goal", event.target.value)} maxLength={500} required />
          <small>说明希望参与者获得什么，例如“每个人至少和 3 位同学完成一次合作”。</small>
        </div>
        <div className="form-field">
          <label htmlFor="participantCount">参与人数</label>
          <input id="participantCount" type="number" min={20} max={100} value={values.participantCount} onChange={(event) => update("participantCount", Number(event.target.value))} required />
        </div>
        <div className="form-field">
          <label htmlFor="budget">总预算（元）</label>
          <input id="budget" type="number" min={1} max={1000} step="0.01" value={values.budget} onChange={(event) => update("budget", Number(event.target.value))} required />
        </div>
        <div className="form-field">
          <label htmlFor="durationHours">活动时长（小时）</label>
          <input id="durationHours" type="number" min={0.5} max={24} step={0.5} value={values.durationHours} onChange={(event) => update("durationHours", Number(event.target.value))} required />
        </div>
        <div className="form-field">
          <label htmlFor="venueType">场地类型</label>
          <input id="venueType" value={values.venueType} onChange={(event) => update("venueType", event.target.value)} maxLength={100} required />
        </div>
        <div className="form-field">
          <label htmlFor="preparationDays">提前准备天数</label>
          <input id="preparationDays" type="number" min={3} max={7} value={values.preparationDays} onChange={(event) => update("preparationDays", Number(event.target.value))} required />
        </div>
        <div className="form-field">
          <label htmlFor="organizerCount">组织者人数</label>
          <input id="organizerCount" type="number" min={1} max={20} value={values.organizerCount} onChange={(event) => update("organizerCount", Number(event.target.value))} />
        </div>
      </div>
      <details>
        <summary>补充限制（可选）</summary>
        <div className="form-grid" style={{ marginTop: 14 }}>
          <div className="form-field full">
            <label htmlFor="candidateTimes">候选时间（每行一个）</label>
            <textarea id="candidateTimes" value={values.candidateTimes} onChange={(event) => update("candidateTimes", event.target.value)} placeholder={"2026-12-03T19:00\n2026-12-03T20:00"} />
          </div>
          <div className="form-field">
            <label htmlFor="dietaryNeeds">饮食需求</label>
            <textarea id="dietaryNeeds" value={values.dietaryNeeds} onChange={(event) => update("dietaryNeeds", event.target.value)} />
          </div>
          <div className="form-field">
            <label htmlFor="accessibilityNeeds">无障碍需求</label>
            <textarea id="accessibilityNeeds" value={values.accessibilityNeeds} onChange={(event) => update("accessibilityNeeds", event.target.value)} />
          </div>
          <div className="form-field">
            <label htmlFor="unacceptableItems">不能接受的项目</label>
            <textarea id="unacceptableItems" value={values.unacceptableItems} onChange={(event) => update("unacceptableItems", event.target.value)} />
          </div>
          <div className="form-field">
            <label htmlFor="otherConstraints">其他限制</label>
            <textarea id="otherConstraints" value={values.otherConstraints} onChange={(event) => update("otherConstraints", event.target.value)} />
          </div>
        </div>
      </details>
      <div className="button-row">
        <button className="primary-button" type="submit" disabled={pending}>
          {pending ? "保存中…" : organizerToken ? "保存简报新版本" : "创建活动并生成令牌"}
        </button>
      </div>
    </form>
  );
}
