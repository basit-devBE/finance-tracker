import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { colors, space } from '@/theme/tokens';

type Props = {
  title?: string;
  children: ReactNode;
  /** Floating content over the scroll view, e.g. the Add button. */
  overlay?: ReactNode;
};

/** Standard tab screen: paper background, safe area at the top, large title, scrolling body. */
export function Screen({ title, children, overlay }: Props) {
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        {title ? (
          <AppText variant="title" accessibilityRole="header" style={styles.title}>
            {title}
          </AppText>
        ) : null}
        <View style={styles.body}>{children}</View>
      </ScrollView>
      {overlay}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: space[5], paddingBottom: space[8] },
  title: { marginTop: space[3], marginBottom: space[4] },
  body: { gap: space[4] },
});
