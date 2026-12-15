import { NativeModule, requireOptionalNativeModule } from 'expo';

export type NativeSms = {
  address: string;
  body: string;
  /** ms since epoch, as a double. */
  date: number;
  subscriptionId: number;
  /** 0 = SIM 1, 1 = SIM 2; missing if Android couldn't tell. */
  simSlot?: number;
};

export type NativeSim = { slot: number; subscriptionId: number; carrier: string; displayName: string };

/** A GCB app notification queued by the native listener. */
export type NativeBankAlert = {
  /** Increasing; acknowledge saved ones with ackBankQueue(last id). */
  id: number;
  package: string;
  title: string;
  /** Missing when Android hid the content (`redacted`). */
  text?: string;
  /** When the app says it happened, ms since epoch. */
  when: number;
  /** When Pebble saw it, ms since epoch. */
  seenAt: number;
  /** Android replaced the text with "Sensitive notification content hidden". */
  redacted: boolean;
};

type Events = { onSmsArrived(): void; onBankAlertArrived(): void };

declare class SmsReaderModule extends NativeModule<Events> {
  setAllowList(senders: string[]): Promise<void>;
  /** Queued messages, oldest first. Call ackQueue(n) once they're saved. */
  peekQueue(): Promise<NativeSms[]>;
  ackQueue(count: number): Promise<void>;
  readInbox(sinceMs: number, limit: number): Promise<NativeSms[]>;
  listSenders(): Promise<{ address: string; count: number }[]>;
  getSims(): Promise<NativeSim[]>;

  // GCB app notifications (feature flag GCB_NOTIFICATIONS)
  hasNotificationAccess(): Promise<boolean>;
  isListenerEnabled(): Promise<boolean>;
  setListenerEnabled(enabled: boolean): Promise<void>;
  /** False when the phone has no such settings screen. */
  openNotificationAccess(): Promise<boolean>;
  openAppInfo(): Promise<boolean>;
  /** Queued GCB notifications, oldest first. Call ackBankQueue(last saved id) once they're saved. */
  peekBankQueue(): Promise<NativeBankAlert[]>;
  ackBankQueue(lastId: number): Promise<void>;
  clearBankQueue(): Promise<void>;
  /** `connected`: Android has the listener connected right now. */
  bankAlertStatus(): Promise<{ missed: number; lastSeenAt: number; connected: boolean }>;
}

/**
 * The SMS reader, or null where it can't exist (Expo Go, web, tests). Screens must handle null
 * and explain that SMS reading needs the full app build.
 */
export const SmsReader = requireOptionalNativeModule<SmsReaderModule>('SmsReader');
