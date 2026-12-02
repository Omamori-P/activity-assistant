"use client";

import { useEffect, useState } from "react";
import { getDesktopApi } from "@/lib/desktop";

interface PrintButtonProps {
  autoPrint?: boolean;
  fileName?: string;
}

export function PrintButton({ autoPrint = false, fileName = "执行包" }: PrintButtonProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedPath, setSavedPath] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    setSavedPath("");
    try {
      const desktop = getDesktopApi();
      if (!desktop) {
        window.print();
        return;
      }
      const result = await desktop.savePdf(fileName);
      if (result.saved && result.filePath) setSavedPath(result.filePath);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "PDF 生成失败");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!autoPrint) return;
    const timer = window.setTimeout(() => void save(), 250);
    return () => window.clearTimeout(timer);
  }, [autoPrint]);

  return (
    <>
      <button className="primary-button no-print" type="button" disabled={busy} onClick={() => void save()}>
        {busy ? "正在生成 PDF…" : "打印 / 另存为 PDF"}
      </button>
      {error ? <span className="tiny" role="alert">{error}</span> : null}
      {savedPath ? <span className="tiny muted">已保存：{savedPath}</span> : null}
    </>
  );
}
