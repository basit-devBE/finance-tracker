import { requireOptionalNativeModule } from 'expo';
import type * as LocalAuthenticationType from 'expo-local-authentication';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Modal, Platform, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Pebble } from '@/components/Pebble';
import { useDb } from '@/db/DbProvider';
import { getSetting, setSetting } from '@/db/settings';
import { colors, space } from '@/theme/tokens';

/**
 * The fingerprint module is native: an older app build without it must still start (the lock
 * is then just unavailable), so it's loaded only if its native half is present.
 */
const LocalAuthentication: typeof LocalAuthenticationType | null = requireOptionalNativeModule('ExpoLocalAuthentication')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('expo-local-authentication') as typeof LocalAuthenticationType)
  : null;

/** Locks again after this long away from the app. */
const RELOCK_AFTER_MS = 60_000;

/** Ask for the fingerprint (or the phone's PIN/pattern as a fallback). */
export async function unlockWithDevice(promptMessage = 'Unlock Finance Tracker'): Promise<boolean> {
  if (!LocalAuthentication) return false;
  const r = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: 'Cancel', disableDeviceFallback: false });
  return r.success;
}

/** Can this phone lock the app (a fingerprint, or at least a screen lock)? */
export async function canLock(): Promise<boolean> {
  if (Platform.OS === 'web' || !LocalAuthentication) return false;
  const level = await LocalAuthentication.getEnrolledLevelAsync();
  return level !== LocalAuthentication.SecurityLevel.NONE;
}

/**
 * When "Lock with fingerprint" is on: covers the app on start and whenever it comes back after
 * more than a minute away, until the owner unlocks. The cover is its own full-screen window
 * (a Modal shown last), so it sits above any open sheet, and it swallows the back button.
 * It also goes up the moment the app leaves the screen, so the recent-apps preview and the
 * first frame back never show money.
 */
export function AppLock() {
  const db = useDb();
  // 'loading' (reading the setting), 'locked' (needs unlock), 'privacy' (away, covered), 'open'.
  const [state, setState] = useState<'loading' | 'locked' | 'privacy' | 'open'>('loading');
  const enabled = useRef(false);
  const awaySince = useRef<number | null>(null);
  const prompting = useRef(false);

  const unlock = useCallback(async () => {
    if (prompting.current) return;
    prompting.current = true;
    try {
      if (await unlockWithDevice()) setState('open');
    } catch (e) {
      console.error('Unlock failed', e);
    } finally {
      prompting.current = false;
    }
  }, []);

  /** Lock, unless the phone can no longer unlock (no fingerprint, no screen lock): then the
   * lock is switched off rather than shutting the owner out of their own data for good. */
  const lock = useCallback(async () => {
    if (!(await canLock())) {
      enabled.current = false;
      await setSetting(db, 'app_lock', '0').catch(() => undefined);
      setState('open');
      return;
    }
    setState('locked');
    void unlock();
  }, [db, unlock]);

  useEffect(() => {
    let alive = true;
    getSetting(db, 'app_lock')
      .then((v) => {
        if (!alive) return;
        enabled.current = v === '1' && Platform.OS !== 'web';
        if (enabled.current) void lock();
        else setState('open');
      })
      // If the setting can't be read, open rather than trap the owner (single user, own phone).
      .catch(() => alive && setState('open'));

    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        // The fingerprint/PIN prompt itself can send the app to the background: don't count that.
        if (prompting.current) return;
        awaySince.current = Date.now();
        if (enabled.current) setState((s) => (s === 'open' ? 'privacy' : s));
        return;
      }
      if (next !== 'active' || awaySince.current == null) return;
      const away = Date.now() - awaySince.current;
      awaySince.current = null;
      void getSetting(db, 'app_lock')
        .then((v) => {
          enabled.current = v === '1';
          if (enabled.current && away >= RELOCK_AFTER_MS) return lock();
          setState((s) => (s === 'privacy' ? 'open' : s));
        })
        .catch(() => setState((s) => (s === 'privacy' ? 'open' : s)));
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [db, lock]);

  if (state === 'open') return null;
  return (
    <Modal visible transparent={false} animationType="none" statusBarTranslucent onRequestClose={() => undefined}>
      <View style={styles.cover} accessibilityViewIsModal>
        {state === 'locked' ? (
          <>
            <Pebble mood="okay" size={88} />
            <AppText variant="heading">Finance Tracker is locked</AppText>
            <AppText muted style={styles.center}>
              Use your fingerprint or your phone’s PIN to open it.
            </AppText>
            <Button label="Unlock" size="lg" style={styles.button} onPress={() => void unlock()} />
          </>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  cover: {
    flex: 1,
    backgroundColor: colors.paper,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[3],
    padding: space[8],
  },
  center: { textAlign: 'center' },
  button: { alignSelf: 'stretch', marginTop: space[4] },
});
