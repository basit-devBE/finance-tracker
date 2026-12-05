import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Chip } from '@/components/Chip';
import { Icon } from '@/components/Icon';
import { Sheet } from '@/components/Sheet';
import { monthGrid, sameDay, startOfDay } from '@/lib/dates';
import { colors, radius, space } from '@/theme/tokens';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** Pick the day a transaction happened. Future days are disabled. */
export function DateSheet({
  visible,
  value,
  onPick,
  onClose,
}: {
  visible: boolean;
  value: Date;
  onPick: (day: Date) => void;
  onClose: () => void;
}) {
  const today = startOfDay(new Date());
  const [shown, setShown] = useState({ y: value.getFullYear(), m: value.getMonth() });
  const atThisMonth = shown.y === today.getFullYear() && shown.m === today.getMonth();
  const monthName = new Date(shown.y, shown.m, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const move = (delta: number) => setShown(({ y, m }) => ({ y: m + delta < 0 ? y - 1 : m + delta > 11 ? y + 1 : y, m: (m + delta + 12) % 12 }));
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);

  return (
    <Sheet visible={visible} onClose={onClose} title="When was it?">
      <View style={styles.quick}>
        <Chip label="Today" selected={sameDay(value, today)} onPress={() => onPick(today)} />
        <Chip label="Yesterday" selected={sameDay(value, yesterday)} onPress={() => onPick(yesterday)} />
      </View>
      <View style={styles.monthBar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={8} onPress={() => move(-1)} style={styles.arrow}>
          <Icon name="back" size={20} />
        </Pressable>
        <AppText variant="bodyStrong" accessibilityRole="header">
          {monthName}
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next month"
          accessibilityState={{ disabled: atThisMonth }}
          disabled={atThisMonth}
          hitSlop={8}
          onPress={() => move(1)}
          style={[styles.arrow, atThisMonth && styles.disabled]}>
          <View style={styles.flip}>
            <Icon name="back" size={20} />
          </View>
        </Pressable>
      </View>
      <View style={styles.week}>
        {WEEKDAYS.map((d, i) => (
          <AppText key={i} variant="caption" style={styles.cell}>
            {d}
          </AppText>
        ))}
      </View>
      {monthGrid(shown.y, shown.m).map((week, wi) => (
        <View key={wi} style={styles.week}>
          {week.map((day, di) => {
            if (!day) return <View key={di} style={styles.cell} />;
            const future = day > today;
            const selected = sameDay(day, value);
            const isToday = sameDay(day, today);
            return (
              <Pressable
                key={di}
                accessibilityRole="button"
                accessibilityLabel={day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
                accessibilityState={{ selected, disabled: future }}
                disabled={future}
                onPress={() => onPick(day)}
                style={styles.cell}>
                <View style={[styles.day, isToday && styles.today, selected && styles.selected]}>
                  <AppText variant="label" color={selected ? colors.onInk : future ? colors.line : colors.ink}>
                    {day.getDate()}
                  </AppText>
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  quick: { flexDirection: 'row', gap: space[2] },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  flip: { transform: [{ scaleX: -1 }] },
  disabled: { opacity: 0.3 },
  week: { flexDirection: 'row' },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center', textAlign: 'center', minHeight: 44 },
  day: { width: 38, height: 38, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  today: { borderWidth: 1.5, borderColor: colors.violet },
  selected: { backgroundColor: colors.ink, borderColor: colors.ink },
});
