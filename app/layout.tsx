import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI 活动策划助手",
  description: "把活动简报推进为可执行的最终方案。",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
