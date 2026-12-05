import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Icon } from '@/components/Icon';
import type { PadKey } from '@/lib/keypad';
import { colors, fonts, radius, space } from '@/theme/tokens';

const ROWS: PadKey[][] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['.', '0', 'back'],
];

/** The Add screen's number pad (mockup .keys). Long-press ⌫ clears. */
export function Keypad({ onKey, onClear }: { onKey: (key: PadKey) => void; onClear: () => void }) {
  return (
    <View style={styles.pad}>
      {ROWS.map((row) => (
        <View key={row.join('')} style={styles.row}>
          {row.map((key) => (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityLabel={key === 'back' ? 'Delete' : key === '.' ? 'Point' : key}
              accessibilityHint={key === 'back' ? 'Long press to clear' : undefined}
              onPress={() => onKey(key)}
              onLongPress={key === 'back' ? onClear : undefined}
              android_ripple={{ color: colors.line, borderless: false }}
              style={({ pressed }) => [styles.key, pressed && styles.pressed]}>
              {key === 'back' ? <Icon name="backspace" size={24} /> : <AppText style={styles.digit}>{key}</AppText>}
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { gap: 6, paddingHorizontal: space[4] },
  row: { flexDirection: 'row', gap: 6 },
  key: { flex: 1, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, overflow: 'hidden' },
  pressed: { backgroundColor: colors.canvas },
  digit: { fontFamily: fonts.displaySemi, fontSize: 24, lineHeight: 30, color: colors.ink },
});
