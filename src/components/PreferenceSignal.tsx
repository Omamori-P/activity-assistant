"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ActivityRecord } from "@/server/activities";
import type { PreferenceSummary } from "@/server/preferences";
import { getParticipantOrigin } from "@/lib/desktop";

interface PreferenceSignalProps {
  activity: ActivityRecord;
  initialSummary: PreferenceSummary;
  onPreferencesChanged?: () => void;
}

export function PreferenceSignal({ activity, initialSummary, onPreferencesChanged }: PreferenceSignalProps) {
  const router = useRouter();
  const [summary, setSummary] = useState(initialSummary);
  const [open, setOpen] = useState(activity.preferencesOpen);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  async function toggleOpen() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/activities/${activity.organizerToken}/preferences`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ open: !open }),
      });
      const body = await response.json();
      if (!response.ok) {
        setError(body.error || "操作失败");
        return;
      }
      setOpen(body.activity.preferencesOpen);
      onPreferencesChanged?.();
      router.refresh();
    } catch {
      setError("网络请求失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/activities/${activity.organizerToken}/preferences`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "刷新失败");
      setSummary(body.summary);
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "刷新失败");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    const origin = await getParticipantOrigin();
    await navigator.clipboard.writeText(`${origin}/p/${activity.participantToken}`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <>
      <div className="button-row" style={{ marginTop: 0 }}>
        <button className="primary-button" type="button" onClick={toggleOpen} disabled={busy || activity.status === "draft"}>
          {open ? "关闭收集" : activity.status === "preferences_closed" ? "重新开启收集" : "开启偏好收集"}
        </button>
        <button className="secondary-button" type="button" onClick={refresh} disabled={busy}>刷新统计</button>
      </div>
      {error ? <div className="form-error" role="alert" style={{ marginTop: 12 }}>{error}</div> : null}
      <div className="link-box" style={{ marginTop: 14, color: "#e9edff", borderColor: "rgba(255,255,255,.25)", background: "rgba(255,255,255,.08)" }}>
        <span style={{ minWidth: 0 }}>/p/{activity.participantToken.slice(0, 10)}…</span>
        <button className="secondary-button" type="button" onClick={copyLink}>{copied ? "已复制" : "复制参与者链接"}</button>
      </div>
      <p style={{ marginBottom: 0 }}><strong>{summary.total}</strong> / 100 份回答 · {summary.sampleSufficient ? "样本量可用于判断" : "至少 3 份才形成有效偏好信号"}</p>
      {summary.dimensions.map((dimension) => (
        <div key={dimension.key}>
          <div className="a-signal-label"><span>{dimension.label}</span><span>{dimension.status}</span></div>
          {dimension.options.map((option) => (
            <div className="a-signal-row" key={option.label}>
              <div className="a-signal-label"><span>{option.label}</span><span>{option.count} 份 · {option.percentage}%</span></div>
              <div className="bar"><span style={{ width: `${option.percentage}%` }} /></div>
            </div>
          ))}
          {dimension.options.length === 0 ? <p className="tiny">暂无数据</p> : null}
        </div>
      ))}
      {summary.hardConflicts.length > 0 ? (
        <div className="a-conflict">
          <b>需处理的硬冲突 · {summary.hardConflicts.length} 条</b>
          {summary.hardConflicts.map((item, index) => <div key={`${item.responseId}-${index}`}>#{item.responseId} {item.type}：{item.text}</div>)}
        </div>
      ) : null}
      {summary.softConflicts.length > 0 ? (
        <div className="a-conflict" style={{ color: "#5c4200", background: "#fff4c2" }}>
          <b>软冲突线索</b>
          {summary.softConflicts.map((item) => <div key={item.dimension}>{item.dimension}：{item.reason}</div>)}
        </div>
      ) : null}
    </>
  );
}
