export interface DesktopStatus {
  origin: string;
  port: number;
  lanEnabled: boolean;
  lanOrigins: string[];
  participantBaseUrl: string;
  hasApiKey: boolean;
  encryptionAvailable: boolean;
  dataDirectory: string;
}

export interface DesktopPrintResult {
  printed: boolean;
  failureReason?: string;
}

export interface DesktopApi {
  getStatus(): Promise<DesktopStatus>;
  saveApiKey(apiKey: string): Promise<DesktopStatus>;
  clearApiKey(): Promise<DesktopStatus>;
  setLanEnabled(enabled: boolean): Promise<DesktopStatus>;
  getParticipantBaseUrl(): Promise<string>;
  openDataDirectory(): Promise<void>;
  printPdf(): Promise<DesktopPrintResult>;
}
