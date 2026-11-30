import { isIPv4 } from "node:net";

export interface NetworkInterfaceLike {
  address: string;
  family: string | number;
  internal: boolean;
}

export type NetworkInterfaces = Record<string, NetworkInterfaceLike[] | undefined>;

export function getLanOrigins(port: number, interfaces: NetworkInterfaces): string[] {
  const addresses = Object.values(interfaces)
    .flatMap((entries) => entries ?? [])
    .filter((entry) => !entry.internal && (entry.family === "IPv4" || entry.family === 4))
    .map((entry) => entry.address)
    .filter((address) => isIPv4(address) && !address.startsWith("127.") && !address.startsWith("169.254."));
  return [...new Set(addresses)].sort().map((address) => `http://${address}:${port}`);
}

export function getParticipantBaseUrl(input: {
  port: number;
  lanEnabled: boolean;
  interfaces: NetworkInterfaces;
}): string {
  if (input.lanEnabled) {
    const lanOrigin = getLanOrigins(input.port, input.interfaces)[0];
    if (lanOrigin) return lanOrigin;
  }
  return `http://127.0.0.1:${input.port}`;
}
