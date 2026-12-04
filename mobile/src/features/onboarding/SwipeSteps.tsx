import { useMemo, type ReactNode } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';

/** How far (px) a horizontal swipe must travel to count as "next" / "back". */
const SWIPE_DISTANCE = 60;

/**
 * Lets the onboarding pages be swiped like a carousel (the step dots suggest it):
 * swipe left → `onNext`, swipe right → `onBack`.
 *
 * Only clearly horizontal drags are claimed, and only in the bubble phase, so vertical
 * scrolling, text fields and switches inside the page keep working normally.
 */
export function SwipeSteps({ children, onNext, onBack }: { children: ReactNode; onNext?: () => void; onBack?: () => void }) {
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 20 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderRelease: (_, g) => {
          if (g.dx <= -SWIPE_DISTANCE) onNext?.();
          else if (g.dx >= SWIPE_DISTANCE) onBack?.();
        },
        onPanResponderTerminationRequest: () => true,
      }),
    [onNext, onBack],
  );

  return (
    <View style={styles.fill} {...responder.panHandlers}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
