import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { CategoryTile } from '@/components/CategoryTile';
import { Chip } from '@/components/Chip';
import { TextField } from '@/components/TextField';
import { createCategory, getCategory, removeCategory, updateCategory } from '@/db/categories';
import { useDb } from '@/db/DbProvider';
import { DataError, type Category, type CategoryKind } from '@/db/types';
import { colors, palette, radius, space, type PaletteName } from '@/theme/tokens';

/** A small set that covers everyday Ghanaian spending and income; easy to tap, nothing to type. */
const EMOJIS = [
  '🍗', '🛒', '🍔', '☕', '🚌', '🚕', '⛽', '📶', '💡', '💧', '🏠', '↗️',
  '🎉', '🎬', '🛍️', '👕', '💇', '❤️', '💊', '📚', '🎓', '👶', '🐾', '⛪',
  '🎁', '💼', '↙️', '✨', '💰', '📈', '🧾', '📱', '✈️', '🏋️', '🙏',
];
const COLORS = Object.keys(palette) as PaletteName[];

/** Add or edit a category: name, emoji, colour, description; remove if not built in. */
export default function CategoryScreen() {
  const params = useLocalSearchParams<{ id: string; kind?: string }>();
  const isNew = params.id === 'new';
  const db = useDb();

  const [kind] = useState<CategoryKind>(params.kind === 'income' ? 'income' : 'expense');
  const [existing, setExisting] = useState<Category | null>(null);
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState(EMOJIS[0]);
  const [color, setColor] = useState<string>('violet');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (isNew) return;
    let alive = true;
    getCategory(db, Number(params.id))
      .then((c) => {
        if (!alive) return;
        if (!c || c.hidden) return router.back();
        setExisting(c);
        setName(c.name);
        setEmoji(c.emoji);
        setColor(c.color);
        setDescription(c.description ?? '');
      })
      .catch((e) => {
        console.error('Category failed to load', e);
        if (alive) setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [db, isNew, params.id]);

  const save = async () => {
    if (busy.current) return;
    if (!name.trim()) return setError('Give the category a name.');
    busy.current = true;
    setSaving(true);
    try {
      const desc = description.trim() || null;
      if (existing) await updateCategory(db, existing.id, { name, emoji, color, description: desc });
      else await createCategory(db, { name, emoji, color, kind, description: desc });
      router.back();
    } catch (e) {
      busy.current = false;
      if (e instanceof DataError) setError(e.message);
      else {
        console.error('Category failed to save', e);
        setError('Couldn’t save. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  const remove = () => {
    if (!existing) return;
    Alert.alert(
      `Remove ${existing.name}?`,
      'If it has transactions it will be archived: they keep it, but you can’t pick it for new ones. Its budget goes.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await removeCategory(db, existing.id);
              router.back();
            } catch (e) {
              if (e instanceof DataError) setError(e.message);
              else {
                console.error('Category failed to remove', e);
                setError('Couldn’t remove this category. Please try again.');
              }
            }
          },
        },
      ],
    );
  };

  const title = isNew ? (kind === 'income' ? 'New income category' : 'New category') : 'Edit category';
  if (!isNew && !existing) {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar title={title} />
        {loadError ? (
          <AppText muted style={styles.center}>
            Couldn’t open this category. Go back and try again.
          </AppText>
        ) : null}
      </SafeAreaView>
    );
  }

  const emojis = EMOJIS.includes(emoji) ? EMOJIS : [emoji, ...EMOJIS];

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title={title} />
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.head}>
            <CategoryTile emoji={emoji} color={color} size={64} />
          </View>
          <TextField
            label="Name"
            value={name}
            onChangeText={(v) => {
              setName(v);
              setError(null);
            }}
            placeholder={kind === 'income' ? 'e.g. Side hustle' : 'e.g. Church'}
            maxLength={30}
            autoFocus={isNew}
          />
          <TextField
            label="Description (optional)"
            value={description}
            onChangeText={setDescription}
            placeholder="What goes in here"
            maxLength={60}
          />

          <View style={styles.section}>
            <AppText variant="caption" style={styles.label}>
              Icon
            </AppText>
            <View style={styles.grid}>
              {emojis.map((e) => {
                const selected = e === emoji;
                return (
                  <Pressable
                    key={e}
                    accessibilityRole="button"
                    accessibilityLabel={`Icon ${e}`}
                    accessibilityState={{ selected }}
                    onPress={() => setEmoji(e)}
                    style={[styles.emojiCell, selected && styles.emojiSelected]}>
                    <AppText style={styles.emoji}>{e}</AppText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.section}>
            <AppText variant="caption" style={styles.label}>
              Colour
            </AppText>
            <View style={styles.chips}>
              {COLORS.map((c) => (
                <Chip
                  key={c}
                  selected={color === c}
                  accessibilityLabel={`${c} colour`}
                  onPress={() => setColor(c)}
                  left={<View style={[styles.swatch, { backgroundColor: palette[c].solid }]} />}
                />
              ))}
            </View>
          </View>

          {error ? (
            <AppText variant="label" color={colors.dangerText} accessibilityLiveRegion="polite">
              {error}
            </AppText>
          ) : null}
          {existing?.system_key ? (
            <AppText variant="caption" style={styles.center}>
              This one is built in (SMS and fees use it), so it can be renamed but not removed.
            </AppText>
          ) : existing ? (
            <Button label="Remove category" variant="danger" onPress={remove} />
          ) : null}
        </ScrollView>
        <View style={styles.bottom}>
          <Button label={isNew ? 'Add category' : 'Save'} size="lg" loading={saving} onPress={save} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  center: { textAlign: 'center', padding: space[2] },
  content: { paddingHorizontal: space[5], paddingBottom: space[8], gap: space[5] },
  head: { alignItems: 'center' },
  section: { gap: space[2] },
  label: { marginLeft: space[1] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[1] },
  emojiCell: { width: 48, height: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  emojiSelected: { backgroundColor: colors.violetWash, borderWidth: 1.5, borderColor: colors.violet },
  emoji: { fontSize: 24, lineHeight: 30 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  swatch: { width: 20, height: 20, borderRadius: radius.full },
  bottom: { paddingHorizontal: space[5], paddingTop: space[2], paddingBottom: space[5], backgroundColor: colors.paper },
});
