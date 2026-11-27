"use client";

import { useEffect, useState } from "react";

interface AiRecord {
  id: string;
  kind: string;
  status: string;
  prompt: string;
  rawResponse: string | null;
  schemaValid: boolean;
  businessValid: boolean;
  durationMs: number;
  error: string | null;
  requestId: string | null;
  createdAt: string;
}

export function AiRecordPanel({ organizerToken, revision }: { organizerToken: string; revision: number }) {
  const [records, setRecords] = useState<AiRecord[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch(`/api/activities/${organizerToken}/ai-records`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "AI 记录读取失败");
        if (active) setRecords(body.records);
      })
      .catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [organizerToken, revision]);

  return (
    <section className="a-panel" id="ai-records">
      <div className="a-panel-head"><div><p className="eyebrow">AI trace</p><h2>AI 生成记录</h2><p>保留提示词、原始响应、校验结果、耗时与失败原因，便于复核。</p></div></div>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      {records.length === 0 ? <div className="empty-state">尚无 AI 调用记录。</div> : (
        <div className="stack">
          {[...records].reverse().map((record) => (
            <details key={record.id}>
              <summary>{record.kind === "plans" ? "方案生成" : "红队评审"} · {record.status === "success" ? "成功" : "失败"} · {record.durationMs} ms</summary>
              <div className="stack" style={{ marginTop: 12 }}>
                <p className="tiny">结构校验：{record.schemaValid ? "通过" : "未通过"}；业务校验：{record.businessValid ? "通过" : "未通过"}；请求 ID：{record.requestId ?? "未返回"}</p>
                {record.error ? <p className="form-error">{record.error}</p> : null}
                <pre className="raw-output">{record.prompt}</pre>
                <pre className="raw-output">{record.rawResponse ?? "无原始响应"}</pre>
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
