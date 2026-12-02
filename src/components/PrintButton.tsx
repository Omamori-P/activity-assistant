"use client";

import { useEffect, useState } from "react";
import { getDesktopApi } from "@/lib/desktop";

interface PrintButtonProps {
  autoPrint?: boolean;
}

export function PrintButton({ autoPrint = false }: PrintButtonProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function openPreview() {
    setBusy(true);
    setError("");
    try {
      const desktop = getDesktopApi();
      if (!desktop) {
        window.print();
        return;
      }
      const result = await desktop.printPdf();
      if (!result.printed) setError(`打印预览未能打开：${result.failureReason || "未知原因"}`);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!autoPrint) return;
    const timer = window.setTimeout(() => void openPreview(), 250);
    return () => window.clearTimeout(timer);
  }, [autoPrint]);

  return (
    <>
      <button className="primary-button no-print" type="button" disabled={busy} onClick={() => void openPreview()}>
        {busy ? "正在打开打印预览…" : "打印 / 另存为 PDF"}
      </button>
      {error ? <span className="tiny" role="alert">{error}</span> : null}
    </>
  );
}
