const forbiddenFileNameChars = /[<>:"/\\|?*\u0000-\u001f]/g;

// 活动名上限 50 字（briefSchema），此处只需保证 Windows 文件名合法
export function packFileName(briefName: string): string {
  const cleaned = briefName
    .trim()
    .replace(forbiddenFileNameChars, "-")
    .replace(/-{2,}/g, "-")
    .replace(/[.\s-]+$/g, "")
    .trim();
  return cleaned || "活动执行包";
}
