import type { DesktopApi, DesktopStatus } from "../../desktop/src/shared";

declare global {
  interface Window {
    activityDesktop?: DesktopApi;
  }
}

export type { DesktopApi, DesktopStatus };

export function getDesktopApi(): DesktopApi | undefined {
  return window.activityDesktop;
}

export async function getParticipantOrigin(): Promise<string> {
  return window.activityDesktop?.getParticipantBaseUrl() ?? window.location.origin;
}
