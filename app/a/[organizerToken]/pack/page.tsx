import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConsoleShell } from "@/components/ConsoleShell";
import { FinalPackDocument } from "@/components/FinalPackDocument";
import { PrintButton } from "@/components/PrintButton";
import { packFileName } from "@/lib/pack-file-name";
import { getActivityByOrganizerToken } from "@/server/activities";
import { getCurrentFinalPack } from "@/server/final-pack";

export const dynamic = "force-dynamic";

// 打印预览与“另存为 PDF”的默认文件名取 document 标题
export async function generateMetadata({
  params,
}: {
  params: Promise<{ organizerToken: string }>;
}): Promise<Metadata> {
  const { organizerToken } = await params;
  const activity = getActivityByOrganizerToken(organizerToken);
  if (!activity) return {};
  return { title: packFileName(activity.brief.name) };
}

export default async function FinalPackPage({
  params,
  searchParams,
}: {
  params: Promise<{ organizerToken: string }>;
  searchParams: Promise<{ print?: string }>;
}) {
  const { organizerToken } = await params;
  const { print } = await searchParams;
  const activity = getActivityByOrganizerToken(organizerToken);
  if (!activity) notFound();
  const pack = getCurrentFinalPack(activity);

  return (
    <ConsoleShell activeStep="pack" organizerToken={organizerToken} eventName={activity.brief.name} statusLabel={pack ? `已定稿 · 修订 ${pack.revision}` : "尚未定稿"}>
      <div className="button-row no-print" style={{ marginTop: 0, marginBottom: 18 }}>
        <Link className="secondary-button" href={`/a/${organizerToken}#pack`}>← 返回编排台</Link>
        {pack ? <PrintButton autoPrint={print === "1"} /> : null}
      </div>
      {pack ? <FinalPackDocument pack={pack} /> : <section className="a-panel"><div className="empty-state">当前活动尚未定稿。请先完成红队问题处理，再回到编排台生成执行包。</div></section>}
    </ConsoleShell>
  );
}
