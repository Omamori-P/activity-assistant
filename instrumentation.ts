export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.RETENTION_AUTO_PURGE === "0") return;

  const { purgeExpiredActivities } = await import("@/server/retention");
  const purge = async () => {
    try {
      const events = purgeExpiredActivities();
      if (events.length) console.info(`活动保留自动清理：删除 ${events.length} 个到期活动`);
    } catch {
      console.error("活动保留自动清理失败");
    }
  };

  await purge();
  setInterval(() => void purge(), 24 * 60 * 60 * 1000).unref();
}
