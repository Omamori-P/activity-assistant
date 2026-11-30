"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function DemoButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function loadDemo() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/demo", { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "演示活动载入失败");
      router.push(`/a/${body.organizerToken}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "演示活动载入失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ marginTop: 14 }}>
      <button className="primary-button" type="button" onClick={loadDemo} disabled={busy}>{busy ? "正在准备合成演示…" : "一键载入演示活动与偏好"}</button>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
    </div>
  );
}
