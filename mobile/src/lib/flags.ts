/**
 * Feature flags. Plain constants, changed by pull request: the app has no network, so there's
 * no remote config. The same value applies to test builds and releases.
 *
 * - `off`: the feature doesn't exist for anyone, and whatever it switched on is switched off
 *   again at the next app start.
 * - `labs`: available as an experiment (Settings → Labs) for whoever goes looking.
 * - `on`: a normal part of the app.
 */
export type FlagState = 'off' | 'labs' | 'on';

/** Reading GCB app notifications (docs/plans/gcb-notifications.md). */
export const GCB_NOTIFICATIONS: FlagState = 'labs';

export const isOn = (state: FlagState) => state !== 'off';
