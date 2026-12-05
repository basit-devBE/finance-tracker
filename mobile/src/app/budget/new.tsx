import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { CategoryTile } from '@/components/CategoryTile';
import { ListRow } from '@/components/ListRow';
import { categoriesWithoutBudget } from '@/db/budgets';
import { useDb } from '@/db/DbProvider';
import type { Category } from '@/db/types';
import { colors, space } from '@/theme/tokens';

/** "New budget": pick a spending category that doesn't have one yet. */
export default function NewBudgetScreen() {
  const db = useDb();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  // On focus, so a category made in "New category" shows up on return.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      categoriesWithoutBudget(db)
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

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="New budget" />
      <ScrollView contentContainerStyle={styles.content}>
        <AppText muted>What would you like to plan for?</AppText>
        {loadError ? (
          <AppText muted>Couldn’t load your categories. Go back and try again.</AppText>
        ) : categories && categories.length === 0 ? (
          <AppText muted>Every spending category already has a budget.</AppText>
        ) : categories ? (
          <Card>
            {categories.map((c, i) => (
              <View key={c.id}>
                {i > 0 ? <Divider /> : null}
                <ListRow
                  title={c.name}
                  subtitle={c.description ?? undefined}
                  left={<CategoryTile emoji={c.emoji} color={c.color} size={36} />}
                  onPress={() => router.replace({ pathname: '/budget/[categoryId]', params: { categoryId: String(c.id) } })}
                />
              </View>
            ))}
          </Card>
        ) : null}
        <Button
          label="+ New category"
          variant="soft"
          onPress={() => router.push({ pathname: '/category/[id]', params: { id: 'new', kind: 'expense' } })}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: space[5], paddingBottom: space[8], gap: space[4] },
});
