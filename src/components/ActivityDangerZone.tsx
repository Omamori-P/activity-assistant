"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function ActivityDangerZone({ organizerToken }: { organizerToken: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    if (!window.confirm("立即删除活动及其偏好、AI 记录、评审和执行包？此操作不可撤销。")) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/activities/${organizerToken}`, { method: "DELETE" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "删除失败");
      router.push("/");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="a-panel" id="data-retention">
      <div className="a-panel-head"><div><p className="eyebrow">Data retention</p><h2>数据删除与保留</h2><p>活动日期后 30 天自动清理；组织者可凭当前令牌立即删除全部关联数据。</p></div></div>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      <button className="secondary-button" type="button" onClick={remove} disabled={busy}>{busy ? "删除中…" : "立即删除此活动"}</button>
    </section>
  );
}
