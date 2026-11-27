"use client";

import { useEffect } from "react";

export function PrintButton({ autoPrint = false }: { autoPrint?: boolean }) {
  useEffect(() => {
    if (!autoPrint) return;
    const timer = window.setTimeout(() => window.print(), 250);
    return () => window.clearTimeout(timer);
  }, [autoPrint]);

  return <button className="primary-button no-print" type="button" onClick={() => window.print()}>打印 / 另存为 PDF</button>;
}
