import { afterEach, describe, expect, it } from "vitest";
import { createBrowserId } from "../src/lib/browser-id";

const originalCrypto = globalThis.crypto;

afterEach(() => {
  Object.defineProperty(globalThis, "crypto", { value: originalCrypto, configurable: true });
});

describe("参与者浏览器标识", () => {
  it("局域网 HTTP 环境没有 randomUUID 时仍生成稳定格式标识", () => {
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: {
        getRandomValues: (bytes: Uint8Array) => {
          bytes.fill(0);
          return bytes;
        },
      },
    });

    expect(createBrowserId()).toBe("00000000-0000-4000-8000-000000000000");
  });
});
