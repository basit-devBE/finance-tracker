import * as LocalAuthentication from 'expo-local-authentication';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Pebble } from '@/components/Pebble';
import { useDb } from '@/db/DbProvider';
import { getSetting } from '@/db/settings';
import { colors, space } from '@/theme/tokens';

/** Locks again after this long away from the app. */
const RELOCK_AFTER_MS = 60_000;

/** Ask for the fingerprint (or the phone's PIN/pattern as a fallback). */
export async function unlockWithDevice(promptMessage = 'Unlock Finance Tracker'): Promise<boolean> {
  const r = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: 'Cancel', disableDeviceFallback: false });
  return r.success;
}

/** Can this phone lock the app (a fingerprint, or at least a screen lock)? */
export async function canLock(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const level = await LocalAuthentication.getEnrolledLevelAsync();
  return level !== LocalAuthentication.SecurityLevel.NONE;
}

/**
 * When "Lock with fingerprint" is on: covers the app on start and whenever it comes back after
 * more than a minute away, until the owner unlocks. Nothing underneath can be seen or touched.
 */
export function AppLock() {
  const db = useDb();
  const [locked, setLocked] = useState<boolean | null>(null); // null = still reading the setting
  const awaySince = useRef<number | null>(null);
  const prompting = useRef(false);

  const unlock = useCallback(async () => {
    if (prompting.current) return;
    prompting.current = true;
    try {
      if (await unlockWithDevice()) setLocked(false);
    } catch (e) {
      console.error('Unlock failed', e);
    } finally {
      prompting.current = false;
    }
  }, []);

  useEffect(() => {
    let alive = true;
    getSetting(db, 'app_lock')
      .then((v) => {
        if (!alive) return;
        const on = v === '1' && Platform.OS !== 'web';
        setLocked(on);
        if (on) void unlock();
      })
      .catch(() => alive && setLocked(false));
    const sub = AppState.addEventListener('change', async (state) => {
      if (state === 'background') {
        // The fingerprint/PIN prompt itself can send the app to the background: don't count that.
        if (!prompting.current) awaySince.current = Date.now();
        return;
      }
      if (state !== 'active' || awaySince.current == null) return;
      const away = Date.now() - awaySince.current;
      awaySince.current = null;
      if (away < RELOCK_AFTER_MS) return;
      if ((await getSetting(db, 'app_lock')) !== '1') return;
      setLocked(true);
      void unlock();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [db, unlock]);

  if (locked === false) return null;
  // While the setting loads, cover with plain paper so nothing flashes.
  return (
    <View style={styles.cover} accessibilityViewIsModal>
      {locked ? (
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
  );
}

const styles = StyleSheet.create({
  cover: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.paper,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[3],
    padding: space[8],
    zIndex: 1000,
    elevation: 1000,
  },
  center: { textAlign: 'center' },
  button: { alignSelf: 'stretch', marginTop: space[4] },
});
