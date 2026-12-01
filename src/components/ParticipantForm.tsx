"use client";

import { useEffect, useState } from "react";
import type { PreferenceAnswers } from "@/server/schemas";
import { createBrowserId } from "@/lib/browser-id";

const emptyAnswers: PreferenceAnswers = {
  availableTimes: [],
  preferredForms: [],
  dietaryRestrictions: "",
  unacceptableItems: "",
  accessibilityNeeds: "",
  notes: "",
};

function getBrowserId(): string {
  const key = "activity-planner-browser-id";
  let value = window.localStorage.getItem(key);
  if (!value) {
    value = createBrowserId();
    window.localStorage.setItem(key, value);
  }
  return value;
}

interface ParticipantFormProps {
  participantToken: string;
  timeOptions: string[];
  formOptions: string[];
  preferencesOpen: boolean;
}

export function ParticipantForm({ participantToken, timeOptions, formOptions, preferencesOpen }: ParticipantFormProps) {
  const [answers, setAnswers] = useState<PreferenceAnswers>(emptyAnswers);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const browserId = getBrowserId();
    fetch(`/api/participants/${participantToken}`, { headers: { "x-browser-id": browserId } })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "读取回答失败");
        if (body.response) setAnswers(body.response);
      })
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : "读取回答失败"))
      .finally(() => setLoaded(true));
  }, [participantToken]);

  function toggle(key: "availableTimes" | "preferredForms", value: string) {
    setAnswers((current) => ({
      ...current,
      [key]: current[key].includes(value) ? current[key].filter((item) => item !== value) : [...current[key], value],
    }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/participants/${participantToken}/response`, {
        method: "PUT",
        headers: { "content-type": "application/json", "x-browser-id": getBrowserId() },
        body: JSON.stringify(answers),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "提交失败");
      setMessage(body.updated ? "已更新你的回答，组织者会看到最新偏好。" : "回答已匿名提交，组织者会看到你的偏好。");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "提交失败");
    } finally {
      setSaving(false);
    }
  }

  if (!preferencesOpen) {
    return <div className="empty-state">本活动当前未开启偏好收集，或收集已经结束。</div>;
  }

  return (
    <form onSubmit={submit} className="stack">
      <fieldset disabled={!loaded || saving} style={{ border: 0, margin: 0, padding: 0 }}>
        <div className="form-field">
          <label>可参加时间（至少选 1 项）</label>
          <div className="checkbox-grid">
            {timeOptions.map((time) => (
              <label key={time}><input type="checkbox" checked={answers.availableTimes.includes(time)} onChange={() => toggle("availableTimes", time)} />{time.replace("T", " ")}</label>
            ))}
          </div>
        </div>
        <div className="form-field" style={{ marginTop: 16 }}>
          <label>更喜欢哪些活动形式（至少选 1 项）</label>
          <div className="checkbox-grid">
            {formOptions.map((form) => (
              <label key={form}><input type="checkbox" checked={answers.preferredForms.includes(form)} onChange={() => toggle("preferredForms", form)} />{form}</label>
            ))}
          </div>
        </div>
        <div className="form-field" style={{ marginTop: 16 }}>
          <label htmlFor="dietary">饮食限制（选填）</label>
          <textarea id="dietary" value={answers.dietaryRestrictions} maxLength={500} onChange={(event) => setAnswers({ ...answers, dietaryRestrictions: event.target.value })} placeholder="如：素食、花生过敏" />
        </div>
        <div className="form-field" style={{ marginTop: 16 }}>
          <label htmlFor="unacceptable">不能接受的项目（选填）</label>
          <textarea id="unacceptable" value={answers.unacceptableItems} maxLength={500} onChange={(event) => setAnswers({ ...answers, unacceptableItems: event.target.value })} placeholder="如：不接受户外长时间暴晒" />
        </div>
        <div className="form-field" style={{ marginTop: 16 }}>
          <label htmlFor="accessibility">无障碍需求（选填）</label>
          <textarea id="accessibility" value={answers.accessibilityNeeds} maxLength={500} onChange={(event) => setAnswers({ ...answers, accessibilityNeeds: event.target.value })} placeholder="如：需要无障碍通道、座位安排或字幕" />
        </div>
        <div className="form-field" style={{ marginTop: 16 }}>
          <label htmlFor="notes">其他建议（选填）</label>
          <textarea id="notes" value={answers.notes} maxLength={1000} onChange={(event) => setAnswers({ ...answers, notes: event.target.value })} placeholder="你希望组织者特别注意什么？" />
        </div>
        <div className="button-row">
          <button className="primary-button" type="submit" disabled={saving || !answers.availableTimes.length || !answers.preferredForms.length}>
            {saving ? "提交中…" : "提交匿名偏好"}
          </button>
        </div>
      </fieldset>
      {message ? <div className="form-success" role="status">{message}</div> : null}
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      <p className="tiny muted">无需登录。同一浏览器再次打开可修改回答；清除浏览器数据后会视为新回答。</p>
    </form>
  );
}
