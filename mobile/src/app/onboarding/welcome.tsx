import { router } from 'expo-router';
import { useRef, useState, type ReactNode } from 'react';
import {
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { Pebble } from '@/components/Pebble';
import { StepDots } from '@/features/onboarding/StepDots';
import { colors, palette, radius, space } from '@/theme/tokens';

type Slide = { key: string; title: string; body: string; art: ReactNode };

/** A tiny sample of the Home summary, to show what "knowing what's left" looks like. */
function LeftCard() {
  return (
    <Card style={styles.sample}>
      <View style={styles.sampleInner}>
        <AppText variant="caption">Spent in December</AppText>
        <AppText variant="title">GH₵2,186.40</AppText>
        <View style={styles.track}>
          <View style={[styles.fill, { width: '78%' }]} />
        </View>
        <View style={styles.pills}>
          <View style={[styles.pill, { backgroundColor: palette.lime.solid }]}>
            <AppText variant="caption" color={colors.ink}>
              GH₵613.60 left
            </AppText>
          </View>
          <View style={styles.pill}>
            <AppText variant="caption" color={colors.ink}>
              13 days to go
            </AppText>
          </View>
        </View>
      </View>
    </Card>
  );
}

function LockArt() {
  return (
    <View style={styles.lockWrap}>
      <Pebble mood="happy" size={120} />
      <View style={styles.lockBadge}>
        <Icon name="lock" size={22} />
      </View>
    </View>
  );
}

const SLIDES: Slide[] = [
  {
    key: 'calm',
    title: 'Money,\ncalmly.',
    body: 'Your MoMo, bank and cash in one place.',
    art: <Pebble mood="happy" size={140} />,
  },
  {
    key: 'left',
    title: 'Always know\nwhat’s left.',
    body: 'Set a budget once. Pebble keeps track and gives you a gentle nudge before you overspend.',
    art: <LeftCard />,
  },
  {
    key: 'private',
    title: 'Your data\nstays yours.',
    body: 'Everything lives on this phone. No sign-up, no bank logins, nothing uploaded.',
    art: <LockArt />,
  },
];

/**
 * Welcome: a short carousel that sells the app. Swiping only changes the slide; the
 * Get started button is the way into setup.
 */
export default function WelcomeScreen() {
  const { width } = useWindowDimensions();
  const scroller = useRef<ScrollViewInstance>(null);
  const [index, setIndex] = useState(0);
  // Slides must be as tall as the scroller so their content can sit in the middle.
  const [height, setHeight] = useState(0);

  // While a dot tap is animating the scroll, ignore scroll updates so the active dot doesn't
  // flicker through the slides in between.
  const jumping = useRef(false);

  // Track the slide while scrolling (not only when it stops), so the dots follow the finger.
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (jumping.current) return;
    const next = Math.max(0, Math.min(SLIDES.length - 1, Math.round(e.nativeEvent.contentOffset.x / width)));
    if (next !== index) setIndex(next);
  };
  const goTo = (slide: number) => {
    jumping.current = true;
    setIndex(slide - 1);
    scroller.current?.scrollTo({ x: (slide - 1) * width, animated: true });
    setTimeout(() => {
      jumping.current = false;
    }, 450);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={32}
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        style={styles.flex}>
        {SLIDES.map((s, i) => (
          <View
            key={s.key}
            style={[styles.slide, { width, height: height || undefined }]}
            accessibilityElementsHidden={i !== index}
            importantForAccessibility={i === index ? 'auto' : 'no-hide-descendants'}>
            <View style={styles.art}>{s.art}</View>
            <AppText variant="hero" accessibilityRole="header" style={styles.title}>
              {s.title}
            </AppText>
            <AppText muted style={styles.body}>
              {s.body}
            </AppText>
          </View>
        ))}
      </ScrollView>
      <View style={styles.bottom}>
        <StepDots step={index + 1} total={SLIDES.length} onSelect={goTo} />
        <Button label="Get started" size="lg" onPress={() => router.push('/onboarding/accounts')} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  slide: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[8], gap: space[4] },
  art: { height: 200, alignItems: 'center', justifyContent: 'center', marginBottom: space[4] },
  title: { textAlign: 'center', fontSize: 44, lineHeight: 46 },
  body: { textAlign: 'center', fontSize: 18, lineHeight: 25 },
  bottom: { paddingHorizontal: space[5], paddingBottom: space[6] },
  sample: { width: 280 },
  sampleInner: { padding: space[5], gap: space[2] },
  track: { height: 8, borderRadius: radius.full, backgroundColor: colors.canvas, overflow: 'hidden', marginTop: space[1] },
  fill: { height: 8, borderRadius: radius.full, backgroundColor: palette.mint.solid },
  pills: { flexDirection: 'row', gap: space[2], marginTop: space[1] },
  pill: { height: 26, paddingHorizontal: space[3], borderRadius: radius.full, backgroundColor: colors.canvas, justifyContent: 'center' },
  lockWrap: { alignItems: 'center', justifyContent: 'center' },
  lockBadge: {
    position: 'absolute',
    right: -6,
    bottom: 4,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: colors.paper,
  },
});
