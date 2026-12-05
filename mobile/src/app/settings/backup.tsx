import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { useFocusEffect } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { reloadAppAsync } from 'expo';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppBar } from '@/components/AppBar';
import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Sheet } from '@/components/Sheet';
import { TextField } from '@/components/TextField';
import { applyRestore, BackupFileError, inspectBackupFile, makeBackupFile, prepareRestore, sweepBackupCache } from '@/db/backup';
import { useDb } from '@/db/DbProvider';
import { exportTransactionsCsv } from '@/db/exportCsv';
import { NewerDatabaseError } from '@/db/migrate';
import { getSetting, setSetting } from '@/db/settings';
import { BackupPassphraseError } from '@/lib/backupCrypto';
import { fullDateTime } from '@/lib/dates';
import { colors, palette, radius, space } from '@/theme/tokens';

const MIN_PASSPHRASE = 8;

/** Settings → Backup & export (spec §3.12). Drive backup comes later; this works without Google. */
export default function BackupScreen() {
  const db = useDb();
  const sqlite = useSQLiteContext();
  const [lastBackup, setLastBackup] = useState<number | null>(null);
  const [protect, setProtect] = useState(false);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy] = useState<'backup' | 'restore' | 'csv' | null>(null);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  // Restore of an encrypted file: ask for its passphrase.
  const [askFor, setAskFor] = useState<{ bytes: Uint8Array } | null>(null);
  const [restorePass, setRestorePass] = useState('');

  useFocusEffect(
    useCallback(() => {
      sweepBackupCache();
      getSetting(db, 'last_backup_at')
        .then((v) => setLastBackup(v ? Number(v) : null))
        .catch(() => undefined);
    }, [db]),
  );

  const passError =
    protect && pass.length > 0 && pass.length < MIN_PASSPHRASE
      ? `At least ${MIN_PASSPHRASE} characters.`
      : protect && pass2.length > 0 && pass !== pass2
        ? 'The two don’t match.'
        : null;
  const canBackup = !protect || (pass.length >= MIN_PASSPHRASE && pass === pass2);

  const share = async (file: File, mimeType: string, dialogTitle: string) => {
    if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available on this phone.');
    try {
      await Sharing.shareAsync(file.uri, { mimeType, dialogTitle });
    } finally {
      // The copy in the cache isn't needed once it has been handed over.
      setTimeout(() => {
        try {
          if (file.exists) file.delete();
        } catch {
          // ignore
        }
      }, 60_000);
    }
  };

  const backup = async () => {
    setBusy('backup');
    setMessage(null);
    try {
      const file = await makeBackupFile(db, sqlite, protect ? pass : undefined);
      await share(file, 'application/octet-stream', 'Save your Finance Tracker backup');
      // Android can't tell whether the share sheet was used or dismissed: say what we know.
      const now = Date.now();
      await setSetting(db, 'last_backup_at', String(now));
      setLastBackup(now);
      setMessage({
        text: `Backup file made${protect ? ', locked with your passphrase' : ''}. Check it reached Drive or Files.`,
      });
    } catch (e) {
      console.error('Backup failed', e);
      setMessage({ text: 'Couldn’t make the backup. Please try again.', bad: true });
    } finally {
      setBusy(null);
    }
  };

  const startRestore = async () => {
    setMessage(null);
    const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    if (picked.canceled || !picked.assets?.[0]) return;
    setBusy('restore');
    try {
      const { bytes, encrypted } = await inspectBackupFile(picked.assets[0].uri);
      if (encrypted) {
        setRestorePass('');
        setAskFor({ bytes });
        return;
      }
      await confirmRestore(bytes);
    } catch (e) {
      showRestoreError(e);
    } finally {
      setBusy(null);
    }
  };

  const showRestoreError = (e: unknown) => {
    if (e instanceof BackupFileError || e instanceof BackupPassphraseError || e instanceof NewerDatabaseError) {
      setMessage({ text: e.message, bad: true });
    } else {
      console.error('Restore failed', e);
      setMessage({ text: 'Couldn’t restore that backup. Your data on this phone is unchanged.', bad: true });
    }
  };

  const confirmRestore = async (bytes: Uint8Array, passphrase?: string) => {
    const { restored, summary } = await prepareRestore(bytes, passphrase);
    const newest = summary.newest ? ` Newest entry: ${fullDateTime(summary.newest).split(' · ')[0]}.` : '';
    Alert.alert(
      'Replace everything on this phone?',
      `The backup has ${summary.accounts} account${summary.accounts === 1 ? '' : 's'} and ${summary.transactions} transaction${
        summary.transactions === 1 ? '' : 's'
      }.${newest} Everything now on this phone will be replaced by it.`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => void restored.closeAsync().catch(() => undefined) },
        {
          text: 'Replace',
          style: 'destructive',
          onPress: async () => {
            setBusy('restore');
            try {
              await applyRestore(db, sqlite, restored, () => reloadAppAsync('Restored a backup'));
            } catch (e) {
              showRestoreError(e);
              setBusy(null);
            }
          },
        },
      ],
    );
  };

  const exportCsv = () => {
    Alert.alert(
      'Export your transactions?',
      'The file isn’t protected: anyone who gets it can read your transactions. Keep it somewhere private.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Export',
          onPress: async () => {
            setBusy('csv');
            setMessage(null);
            try {
              const { csv, count } = await exportTransactionsCsv(db);
              const file = new File(Paths.cache, `finance-tracker-transactions-${new Date().toISOString().slice(0, 10)}.csv`);
              if (file.exists) file.delete();
              file.create();
              await file.write(csv);
              await share(file, 'text/csv', 'Export transactions');
              setMessage({ text: `Exported ${count} transaction${count === 1 ? '' : 's'}.` });
            } catch (e) {
              console.error('CSV export failed', e);
              setMessage({ text: 'Couldn’t export. Please try again.', bad: true });
            } finally {
              setBusy(null);
            }
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safe}>
      <AppBar title="Backup & export" />
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <AppText variant="label" muted>
            Your data lives only on this phone. A backup file is a full copy you can keep in Google Drive, Files or
            anywhere else, and restore on this phone or a new one.
          </AppText>

          <Card>
            <View style={styles.cardBody}>
              <AppText variant="heading">Save a backup file</AppText>
              <AppText variant="caption">
                {lastBackup ? `Last backup: ${fullDateTime(lastBackup)}` : 'No backup yet.'}
              </AppText>
              <View style={styles.switchRow}>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">Protect with a passphrase</AppText>
                  <AppText variant="caption">Locks the file so no one else can read it.</AppText>
                </View>
                <Switch
                  value={protect}
                  onValueChange={setProtect}
                  accessibilityLabel="Protect with a passphrase"
                  trackColor={{ true: palette.mint.solid, false: colors.trackOff }}
                  thumbColor={colors.card}
                />
              </View>
              {protect ? (
                <>
                  <TextField label="Passphrase" value={pass} onChangeText={setPass} secureTextEntry autoCapitalize="none" />
                  <TextField
                    label="Type it again"
                    value={pass2}
                    onChangeText={setPass2}
                    secureTextEntry
                    autoCapitalize="none"
                    error={passError ?? undefined}
                  />
                  <View style={styles.warn}>
                    <AppText variant="label">
                      If you forget this passphrase, the backup can’t be opened by anyone, including you. Write it down
                      somewhere safe.
                    </AppText>
                  </View>
                </>
              ) : null}
              <Button label="Save backup file" loading={busy === 'backup'} disabled={!canBackup || busy != null} onPress={() => void backup()} />
            </View>
          </Card>

          <Card>
            <View style={styles.cardBody}>
              <AppText variant="heading">Restore from a backup file</AppText>
              <AppText variant="caption">Replaces everything on this phone with the backup. You’ll see what’s in it first.</AppText>
              <Button label="Choose a backup file" variant="soft" loading={busy === 'restore'} disabled={busy != null} onPress={() => void startRestore()} />
            </View>
          </Card>

          <Card>
            <View style={styles.cardBody}>
              <AppText variant="heading">Export transactions</AppText>
              <AppText variant="caption">A spreadsheet file (CSV) of every transaction, for Excel or Google Sheets.</AppText>
              <Button label="Export CSV" variant="soft" loading={busy === 'csv'} disabled={busy != null} onPress={exportCsv} />
            </View>
          </Card>

          {message ? (
            <AppText variant="label" color={message.bad ? colors.dangerText : colors.ink} style={styles.center} accessibilityLiveRegion="polite">
              {message.text}
            </AppText>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      {askFor ? (
        <Sheet visible title="This backup is locked" onClose={() => setAskFor(null)}>
          <AppText variant="label" muted>
            Enter the passphrase it was saved with.
          </AppText>
          <TextField label="Passphrase" value={restorePass} onChangeText={setRestorePass} secureTextEntry autoCapitalize="none" autoFocus />
          <Button
            label="Open backup"
            loading={busy === 'restore'}
            disabled={!restorePass || busy != null}
            onPress={async () => {
              const bytes = askFor.bytes;
              setBusy('restore');
              try {
                setAskFor(null);
                await confirmRestore(bytes, restorePass);
              } catch (e) {
                showRestoreError(e);
              } finally {
                setBusy(null);
              }
            }}
          />
        </Sheet>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  content: { paddingHorizontal: space[5], paddingBottom: space[10], gap: space[4] },
  cardBody: { padding: space[5], gap: space[3] },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  warn: { padding: space[3], borderRadius: radius.md, backgroundColor: palette.honey.tint },
});
