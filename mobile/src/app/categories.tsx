import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { CategoryTile } from '@/components/CategoryTile';
import { ListRow } from '@/components/ListRow';
import { listCategories } from '@/db/categories';
import { useDb } from '@/db/DbProvider';
import type { Category, CategoryKind } from '@/db/types';
import { colors, radius, shadow, space } from '@/theme/tokens';

/** Spending and income categories (mockup categories). Tap to edit; add new ones. */
export default function CategoriesScreen() {
  const db = useDb();
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      listCategories(db)
        .then((c) => alive && setCategories(c))
        .catch((e) => {
          console.error('Categories failed to load', e);
          if (alive) setLoadError(true);
        });
      return () => {
        alive = false;
      };
    }, [db]),
  );

  const shown = (categories ?? []).filter((c) => c.kind === kind);

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="Categories" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.segmented} accessibilityRole="tablist">
          {(['expense', 'income'] as const).map((k) => {
            const active = k === kind;
            return (
              <Pressable
                key={k}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setKind(k)}
                style={[styles.segment, active && styles.segmentActive]}>
                <AppText variant="label" color={active ? colors.ink : colors.muted}>
                  {k === 'expense' ? 'Spending' : 'Income'}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        {loadError ? (
          <AppText muted>Couldn’t load your categories. Go back and try again.</AppText>
        ) : categories ? (
          <Card>
            {shown.map((c, i) => (
              <View key={c.id}>
                {i > 0 ? <Divider /> : null}
                <ListRow
                  title={c.name}
                  subtitle={c.description ?? undefined}
                  left={<CategoryTile emoji={c.emoji} color={c.color} size={36} />}
                  onPress={() => router.push({ pathname: '/category/[id]', params: { id: String(c.id) } })}
                />
              </View>
            ))}
          </Card>
        ) : null}
        <Button
          label="+ New category"
          variant="soft"
          onPress={() => router.push({ pathname: '/category/[id]', params: { id: 'new', kind } })}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: space[5], paddingBottom: space[8], gap: space[4] },
  segmented: { flexDirection: 'row', padding: 3, borderRadius: radius.full, backgroundColor: colors.canvas },
  segment: { flex: 1, height: 44, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  segmentActive: { backgroundColor: colors.card, ...shadow.sm },
});
