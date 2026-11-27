"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FinalPack } from "@/server/final-pack";
import type { ReviewReadiness } from "@/server/reviews";
import { finalPackSectionTitles } from "@/shared/final-pack-sections";

interface FinalPackPanelProps {
  organizerToken: string;
  revision: number;
  onRevisionCreated: () => void;
}

interface FinalPackState {
  pack: FinalPack | null;
  history: FinalPack[];
  readiness: ReviewReadiness;
}

export function FinalPackPanel({ organizerToken, revision, onRevisionCreated }: FinalPackPanelProps) {
  const router = useRouter();
  const [state, setState] = useState<FinalPackState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch(`/api/activities/${organizerToken}/final-pack`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "执行包读取失败");
        if (active) setState(body);
      })
      .catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [organizerToken, revision]);

  async function act(action: "finalize" | "revision") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/activities/${organizerToken}/final-pack${action === "revision" ? "/revision" : ""}`, { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "执行包操作失败");
      const refreshed = await fetch(`/api/activities/${organizerToken}/final-pack`).then((result) => result.json());
      setState(refreshed);
      if (action === "revision") onRevisionCreated();
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "执行包操作失败");
    } finally {
      setBusy(false);
    }
  }

  const sectionKeys = Object.keys(finalPackSectionTitles) as Array<keyof typeof finalPackSectionTitles>;

  return (
    <section className="a-pack" id="pack">
      <p className="eyebrow">05 / Execution pack</p>
      <h2>执行包</h2>
      <p>{state?.pack ? `已锁定修订 ${state.pack.revision}，方案 v${state.pack.planVersion.version}。` : "完成评审并定稿后生成。"}</p>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      {!state?.pack && state && !state.readiness.canFinalize ? (
        <p className="tiny">定稿阻断：{state.readiness.blockers.join("；")}</p>
      ) : null}
      <ol className="a-pack-list" aria-label="执行包十部分目录">
        {sectionKeys.map((key, index) => (
          <li key={key}>
            {state?.pack ? <Link href={`/a/${organizerToken}/pack#${key}`}>{String(index + 1).padStart(2, "0")} {finalPackSectionTitles[key]}</Link> : <span>{String(index + 1).padStart(2, "0")} {finalPackSectionTitles[key]}</span>}
          </li>
        ))}
      </ol>
      {state?.pack ? (
        <div className="stack" style={{ marginTop: 16 }}>
          <div className="button-row" style={{ marginTop: 0 }}>
            <Link className="primary-button" href={`/a/${organizerToken}/pack`}>查看完整执行包</Link>
            <Link className="secondary-button" href={`/api/activities/${organizerToken}/final-pack/export?format=markdown`}>Markdown</Link>
            <Link className="secondary-button" href={`/api/activities/${organizerToken}/final-pack/export?format=json`}>JSON</Link>
            <Link className="secondary-button" href={`/a/${organizerToken}/pack?print=1`}>打印 PDF</Link>
          </div>
          <button className="a-pack-button" type="button" disabled={busy} onClick={() => act("revision")}>{busy ? "处理中…" : "复制修订版"}</button>
          {state.history.length > 1 ? <span className="tiny">已保留 {state.history.length} 个历史定稿版本。</span> : null}
        </div>
      ) : (
        <button className="a-pack-button" type="button" disabled={busy || !state?.readiness.canFinalize} onClick={() => act("finalize")}>{busy ? "定稿中…" : "定稿并生成执行包"}</button>
      )}
    </section>
  );
}
