import { describe, expect, it } from "vitest";
import { getLanOrigins, getParticipantBaseUrl } from "../desktop/src/network";

const interfaces = {
  Ethernet: [
    { address: "192.168.1.20", family: "IPv4", internal: false },
    { address: "fe80::1", family: "IPv6", internal: false },
  ],
  Loopback: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
  Fallback: [{ address: "169.254.1.5", family: "IPv4", internal: false }],
};

describe("桌面局域网地址", () => {
  it("只返回可供参与者访问的 IPv4 局域网来源", () => {
    expect(getLanOrigins(32145, interfaces)).toEqual(["http://192.168.1.20:32145"]);
  });

  it("关闭局域网时使用本机来源，开启后优先使用局域网来源", () => {
    expect(getParticipantBaseUrl({ port: 32145, lanEnabled: false, interfaces })).toBe("http://127.0.0.1:32145");
    expect(getParticipantBaseUrl({ port: 32145, lanEnabled: true, interfaces })).toBe("http://192.168.1.20:32145");
  });
});
