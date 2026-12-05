import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Icon } from '@/components/Icon';
import { useDb } from '@/db/DbProvider';
import { inboxCount } from '@/db/smsInbox';
import { colors, radius, space } from '@/theme/tokens';

/** "2 payments found in your SMS · Tap to confirm them" (mockups home and activity). Hidden at 0. */
export function InboxBanner() {
  const db = useDb();
  const [count, setCount] = useState(0);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      inboxCount(db)
        .then((n) => alive && setCount(n))
        .catch((e) => console.error('Inbox count failed', e));
      return () => {
        alive = false;
      };
    }, [db]),
  );

  if (!count) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${count} payment${count === 1 ? '' : 's'} found in your SMS. Tap to check`}
      onPress={() => router.push('/review')}
      style={({ pressed }) => [styles.banner, pressed && { opacity: 0.85 }]}>
      <View style={styles.dot} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong">
          {count} payment{count === 1 ? '' : 's'} found in your SMS
        </AppText>
        <AppText variant="caption">Tap to check {count === 1 ? 'it' : 'them'}</AppText>
      </View>
      <Icon name="chevron" size={18} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    minHeight: 60,
    paddingHorizontal: space[4],
    paddingVertical: space[3],
    borderRadius: radius.lg,
    backgroundColor: colors.violetWash,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.violet },
  flex: { flex: 1 },
});
