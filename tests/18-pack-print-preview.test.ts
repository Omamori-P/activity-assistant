import fs from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { describe, expect, it } from "vitest";

function readSource(relativePath: string): string {
  return fs.readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

describe("工单 08 补充：执行包 PDF 输出链路", () => {
  it("桌面端调用系统打印预览，源码中不再出现 webContents.printToPDF", () => {
    const main = readSource("../desktop/src/main.ts");
    const preload = readSource("../desktop/src/preload.cts");
    const printButton = readSource("../src/components/PrintButton.tsx");

    expect(main).not.toContain("printToPDF");
    expect(main).toContain('ipcMain.handle("desktop:print-pdf"');
    expect(main).toContain("webContents.print({ silent: false, printBackground: true }");
    expect(preload).toContain('"desktop:print-pdf"');
    expect(preload).not.toContain("savePdf");
    expect(printButton).toContain("window.print()");
    expect(printButton).not.toContain("savePdf");
  });

  it("不引入服务端 PDF 排版依赖", () => {
    const pkg = JSON.parse(readSource("../package.json")) as { dependencies: Record<string, string> };

    expect(Object.keys(pkg.dependencies)).not.toContain("pdf-lib");
    expect(Object.keys(pkg.dependencies)).not.toContain("@pdf-lib/fontkit");
  });
});
