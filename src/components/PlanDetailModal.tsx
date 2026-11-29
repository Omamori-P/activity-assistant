"use client";

import { useEffect, useRef } from "react";
import type { Plan } from "@/server/schemas";

interface PlanDetailModalProps {
  plan: Plan;
  onClose: () => void;
}

export function PlanDetailModal({ plan, onClose }: PlanDetailModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog?.showModal();
    return () => {
      dialog?.close();
      opener?.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="plan-detail-modal"
      aria-labelledby="plan-detail-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="plan-detail-content">
        <div className="a-panel-head">
          <div><p className="eyebrow">Read-only plan</p><h2 id="plan-detail-title">{plan.name}</h2><p>{plan.kind} · {plan.theme}</p></div>
          <button className="secondary-button" type="button" onClick={onClose} aria-label="关闭执行细节">关闭</button>
        </div>
        <div className="detail-list">
          <div><span>适用场景</span><strong>{plan.suitableFor}</strong></div>
          <div><span>参与门槛</span><strong>{plan.participationThreshold}</strong></div>
          <div><span>准备工时</span><strong>{plan.prepHours} 小时</strong></div>
          <div><span>活动流程</span><strong>{plan.flow.map((step, index) => `${index + 1}. ${step}`).join("；")}</strong></div>
          <div><span>预算明细</span><strong>{plan.budgetItems.map((item) => `${item.category}·${item.name} ${item.quantity} × ¥${item.unitPrice} = ¥${Math.round(item.quantity * item.unitPrice * 100) / 100}`).join("；")}；合计 ¥{plan.totalBudget}</strong></div>
          <div><span>物料清单</span><strong>{plan.materials.join("、")}</strong></div>
          <div><span>分工任务</span><strong>{plan.tasks.map((task) => `${task.title}（${task.owner}，${task.deadline}，交付：${task.deliverable}）`).join("；")}</strong></div>
          <div><span>风险预案</span><strong>{plan.risks.map((risk) => `${risk.trigger} → ${risk.action}（${risk.owner}）`).join("；")}</strong></div>
          <div><span>机会成本</span><strong>换来：{plan.opportunityCost.benefit}；牺牲：{plan.opportunityCost.sacrifice}</strong></div>
          <div><span>需人工核实</span><strong>{plan.needsVerification.join("；") || "无"}</strong></div>
        </div>
      </div>
    </dialog>
  );
}
