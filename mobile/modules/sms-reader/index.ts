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

type Events = { onSmsArrived(): void };

declare class SmsReaderModule extends NativeModule<Events> {
  setAllowList(senders: string[]): Promise<void>;
  /** Queued messages, oldest first. Call ackQueue(n) once they're saved. */
  peekQueue(): Promise<NativeSms[]>;
  ackQueue(count: number): Promise<void>;
  readInbox(sinceMs: number, limit: number): Promise<NativeSms[]>;
  listSenders(): Promise<{ address: string; count: number }[]>;
  getSims(): Promise<NativeSim[]>;
}

/**
 * The SMS reader, or null where it can't exist (Expo Go, web, tests). Screens must handle null
 * and explain that SMS reading needs the full app build.
 */
export const SmsReader = requireOptionalNativeModule<SmsReaderModule>('SmsReader');
