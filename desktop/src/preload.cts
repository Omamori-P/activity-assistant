import { contextBridge, ipcRenderer } from "electron";
import type { DesktopApi, DesktopStatus } from "./shared.js";

const api: DesktopApi = {
  getStatus: () => ipcRenderer.invoke("desktop:get-status"),
  saveApiKey: (apiKey: string) => ipcRenderer.invoke("desktop:save-api-key", apiKey),
  clearApiKey: () => ipcRenderer.invoke("desktop:clear-api-key"),
  setLanEnabled: (enabled: boolean) => ipcRenderer.invoke("desktop:set-lan-enabled", enabled),
  getParticipantBaseUrl: () => ipcRenderer.invoke("desktop:get-participant-base-url"),
  openDataDirectory: () => ipcRenderer.invoke("desktop:open-data-directory"),
  savePdf: (fileName: string) => ipcRenderer.invoke("desktop:save-pdf", fileName),
};

contextBridge.exposeInMainWorld("activityDesktop", api);

export type { DesktopStatus };
