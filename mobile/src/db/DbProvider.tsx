import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Pebble } from '@/components/Pebble';
import { colors, space } from '@/theme/tokens';

import type { Db } from './db.ts';
import { expoDb } from './expoDb.ts';
import { NewerDatabaseError, openAndMigrate } from './migrate.ts';

export const DATABASE_NAME = 'finance.db';

/**
 * Opens finance.db, applies pragmas and migrations before any screen renders, and shows a
 * calm error screen (instead of crashing) if the database can't be opened.
 */
export function DbProvider({ children }: { children: ReactNode }) {
  const [error, setError] = useState<Error | null>(null);

  if (error) return <DbErrorScreen error={error} />;

  return (
    <SQLiteProvider
      databaseName={DATABASE_NAME}
      onInit={(sqlite) => openAndMigrate(expoDb(sqlite)).then(() => undefined)}
      onError={setError}>
      {children}
    </SQLiteProvider>
  );
}

// One Db (and so one write queue) per connection, shared by every component, so writes from
// different screens can never interleave.
const handles = new WeakMap<object, Db>();

/** The app's database handle. */
export function useDb(): Db {
  const sqlite = useSQLiteContext();
  return useMemo(() => {
    let db = handles.get(sqlite);
    if (!db) {
      db = expoDb(sqlite);
      handles.set(sqlite, db);
    }
    return db;
  }, [sqlite]);
}

function DbErrorScreen({ error }: { error: Error }) {
  const newer = error instanceof NewerDatabaseError;
  useEffect(() => {
    if (!newer) console.error('Database failed to open', error);
    SplashScreen.hideAsync();
  }, [error, newer]);
  return (
    <View style={styles.error}>
      <Pebble mood="worried" size={72} />
      <AppText variant="heading" accessibilityRole="header">
        {newer ? 'Please update the app' : 'Something went wrong opening your data'}
      </AppText>
      <AppText muted style={styles.center}>
        {newer
          ? error.message
          : 'Your data is safe and nothing was changed. Close the app and open it again.'}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  error: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[3],
    padding: space[8],
    backgroundColor: colors.paper,
  },
  center: { textAlign: 'center' },
});
