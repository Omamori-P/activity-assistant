"use client";

import { useEffect, useRef, useState } from "react";
import type { DesktopStatus } from "@/lib/desktop";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function DesktopSettings() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<DesktopStatus | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function refresh() {
    if (!window.activityDesktop) return;
    try {
      setStatus(await window.activityDesktop.getStatus());
    } catch (refreshError) {
      setError(messageOf(refreshError));
    }
  }

  useEffect(() => {
    if (!window.activityDesktop) return;
    setAvailable(true);
    void refresh();
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open) dialog?.showModal();
    else dialog?.close();
  }, [open]);

  function reloadAt(nextStatus: DesktopStatus) {
    const current = new URL(window.location.href);
    window.location.assign(`${nextStatus.origin}${current.pathname}${current.search}${current.hash}`);
  }

  async function saveApiKey() {
    if (!window.activityDesktop) return;
    setBusy(true);
    setError("");
    try {
      reloadAt(await window.activityDesktop.saveApiKey(apiKey));
    } catch (saveError) {
      setError(messageOf(saveError));
      setBusy(false);
    }
  }

  async function clearApiKey() {
    if (!window.activityDesktop) return;
    setBusy(true);
    setError("");
    try {
      reloadAt(await window.activityDesktop.clearApiKey());
    } catch (clearError) {
      setError(messageOf(clearError));
      setBusy(false);
    }
  }

  async function setLanEnabled(enabled: boolean) {
    if (!window.activityDesktop) return;
    setBusy(true);
    setError("");
    try {
      reloadAt(await window.activityDesktop.setLanEnabled(enabled));
    } catch (lanError) {
      setError(messageOf(lanError));
      setBusy(false);
    }
  }

  async function openDataDirectory() {
    if (!window.activityDesktop) return;
    try {
      await window.activityDesktop.openDataDirectory();
    } catch (openError) {
      setError(messageOf(openError));
    }
  }

  if (!available) return null;

  return (
    <>
      <button className="secondary-button" type="button" onClick={() => setOpen(true)}>桌面设置</button>
      <dialog
        ref={dialogRef}
        className="plan-detail-modal"
        aria-labelledby="desktop-settings-title"
        onCancel={(event) => { event.preventDefault(); setOpen(false); }}
        onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}
      >
        <div className="plan-detail-content stack">
          <div className="a-panel-head">
            <div><p className="eyebrow">Desktop settings</p><h2 id="desktop-settings-title">桌面设置</h2><p>配置真实 AI 和局域网参与者访问。</p></div>
            <button className="secondary-button" type="button" onClick={() => setOpen(false)}>关闭</button>
          </div>

          {error ? <div className="form-error" role="alert">{error}</div> : null}

          <section className="a-panel">
            <h3>DeepSeek API Key</h3>
            <p className="tiny">{status?.hasApiKey ? "已配置密钥，可调用真实 AI。" : "尚未配置密钥；演示活动仍可使用，真实 AI 功能不可用。"}</p>
            <div className="form-field">
              <label htmlFor="desktop-api-key">{status?.hasApiKey ? "替换 API Key" : "API Key"}</label>
              <input
                id="desktop-api-key"
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="sk-..."
                autoComplete="off"
                spellCheck={false}
                disabled={busy || !status?.encryptionAvailable}
                style={{ width: "100%" }}
              />
            </div>
            {!status?.encryptionAvailable ? <p className="form-error">当前 Windows 用户无法启用凭证加密，不能保存 API Key。</p> : null}
            <div className="button-row">
              <button className="primary-button" type="button" onClick={saveApiKey} disabled={busy || !apiKey.trim() || !status?.encryptionAvailable}>保存并重启本地服务</button>
              {status?.hasApiKey ? <button className="secondary-button" type="button" onClick={clearApiKey} disabled={busy}>清除密钥</button> : null}
            </div>
            <p className="tiny">密钥只保存在当前 Windows 用户下，不会写入安装包或活动数据库。</p>
          </section>

          <section className="a-panel">
            <h3>局域网参与者</h3>
            <label style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={status?.lanEnabled ?? false}
                onChange={(event) => void setLanEnabled(event.target.checked)}
                disabled={busy || !status}
              />
              允许同一局域网的手机打开参与者链接
            </label>
            {status?.lanEnabled ? (
              <>
                <div className="form-field" style={{ marginTop: 14 }}>
                  <label htmlFor="desktop-participant-origin">参与者访问地址</label>
                  <input id="desktop-participant-origin" readOnly value={status.participantBaseUrl} onFocus={(event) => event.target.select()} />
                </div>
                {status.lanOrigins.length === 0 ? <p className="form-error">当前未检测到可用局域网地址。</p> : <p className="tiny">若手机无法访问，请在 Windows 防火墙中允许本应用访问专用网络。</p>}
              </>
            ) : <p className="tiny">默认仅本机访问。开启后，分享链接会使用局域网 IP。</p>}
          </section>

          <section className="a-panel">
            <h3>数据目录</h3>
            <p className="tiny">活动数据库和设置保存在这里，重新安装不会删除。</p>
            <div className="link-box"><span style={{ minWidth: 0 }}>{status?.dataDirectory ?? "读取中…"}</span><button className="secondary-button" type="button" onClick={openDataDirectory} disabled={!status}>打开目录</button></div>
          </section>
        </div>
      </dialog>
    </>
  );
}
