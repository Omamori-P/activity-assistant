"use client";

import Link from "next/link";
import { DesktopSettings } from "./DesktopSettings";

const steps = [
  { key: "brief", number: "01", label: "活动简报", href: "brief" },
  { key: "plans", number: "02", label: "方案比选", href: "plans" },
  { key: "preferences", number: "03", label: "偏好协调", href: "preferences" },
  { key: "redteam", number: "04", label: "红队评审", href: "redteam" },
  { key: "pack", number: "05", label: "执行包", href: "pack" },
] as const;

export type ConsoleStep = (typeof steps)[number]["key"];

interface ConsoleShellProps {
  activeStep: ConsoleStep;
  organizerToken?: string;
  eventName?: string;
  statusLabel?: string;
  synthetic?: boolean;
  children: React.ReactNode;
}

export function ConsoleShell({
  activeStep,
  organizerToken,
  eventName = "尚未创建活动",
  statusLabel = "草稿",
  synthetic = false,
  children,
}: ConsoleShellProps) {
  return (
    <div className="a-shell">
      <aside className="a-sidebar">
        <Link className="a-brand" href="/">
          <span className="a-brand-mark">活</span>
          <span>AI 活动策划助手</span>
        </Link>
        <nav className="a-steps" aria-label="活动流程">
          {steps.map((step) => {
            const href = organizerToken ? `/a/${organizerToken}#${step.href}` : `#${step.href}`;
            return (
              <Link
                key={step.key}
                className={`a-step${activeStep === step.key ? " active" : ""}`}
                href={href}
                aria-current={activeStep === step.key ? "step" : undefined}
              >
                <b>{step.number}</b>
                <span>{step.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="a-side-note">
          <strong>当前状态：{statusLabel}</strong>
          沿着步骤推进，定稿前先处理偏好冲突与红队问题。
        </div>
      </aside>
      <main className="a-main">
        <header className="a-topbar">
          <div>
            <span className="prototype-flag">Activity Console</span>
            <div className="a-event">{eventName}</div>
          </div>
          <div className="button-row" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
            {synthetic ? <span className="synthetic">合成演示数据</span> : null}
            <DesktopSettings />
          </div>
        </header>
        {children}
      </main>
    </div>
  );
}
