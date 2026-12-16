import { isOn, type FlagState } from './flags.ts';

/**
 * GCB app notifications ("bank alerts"): what the native listener should be doing.
 * Pure, so it's tested without a phone (spec: docs/plans/gcb-notifications.md §3.1).
 *
 * The listener component's on/off state survives app updates, so this runs at every app start
 * and whenever the switch changes: a build with the flag `off` switches off what an earlier
 * build switched on, and empties its queue.
 */

/** Settings key for the user's switch ('1' = on). */
export const BANK_ALERTS_SETTING = 'bank_alerts_enabled';
/** How many GCB notifications arrived with their text hidden by Android (not saved). */
export const BANK_ALERTS_HIDDEN_SETTING = 'bank_alerts_hidden';

export type ListenerPlan = {
  /** Switch the component on (true) or off (false), or leave it (null). */
  setEnabled: boolean | null;
  /** Forget everything queued (the feature or the switch is off). */
  clearQueue: boolean;
  /**
   * Turn the user's switch off too (the flag is off). Otherwise a later build with the flag back
   * on would start listening again by itself, using the access Android still remembers.
   */
  resetSwitch: boolean;
};

export function planListener(flag: FlagState, switchOn: boolean, componentEnabled: boolean): ListenerPlan {
  const listen = isOn(flag) && switchOn;
  if (listen) return { setEnabled: componentEnabled ? null : true, clearQueue: false, resetSwitch: false };
  return { setEnabled: componentEnabled ? false : null, clearQueue: true, resetSwitch: !isOn(flag) && switchOn };
}

/** Where setup stands, for Settings (plan §7). */
export type SetupStep =
  /** The user's switch is off. */
  | 'off'
  /** The switch is on but the listener didn't switch on: try again. */
  | 'listener'
  /** Waiting for Android's notification access (the user's part). */
  | 'access'
  /** Access granted; Android hasn't connected the listener yet. */
  | 'connecting'
  | 'listening';

export function setupStep(s: { switchOn: boolean; componentOn: boolean; access: boolean; connected: boolean }): SetupStep {
  if (!s.switchOn) return 'off';
  if (!s.componentOn) return 'listener';
  if (!s.access) return 'access';
  return s.connected ? 'listening' : 'connecting';
}

/** The short value on the Settings row. */
export function setupLabel(step: SetupStep): string {
  return step === 'off' ? 'Off' : step === 'listening' || step === 'connecting' ? 'On' : 'Finish setup';
}
