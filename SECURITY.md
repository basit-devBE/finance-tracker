# Security

Finance Tracker keeps all data on the phone and makes no network requests. Problems that could expose a user's data still matter: the database, backup files, the SMS receiver, or the app lock.

## Reporting a problem

Please report it **privately** through [GitHub's private vulnerability reporting](https://github.com/basit-devBE/finance-tracker/security/advisories/new), not as a public issue. Include steps to reproduce and the app version. Don't include anyone's real financial data or SMS messages.

You'll get a reply as soon as possible. Fixes are released as a new APK version.

## What's in scope

- Reading app data from outside the app: other apps, backups, logs
- Weaknesses in backup encryption (AES-256-GCM, with the key derived using PBKDF2-SHA256)
- The app lock being bypassable
- The SMS receiver storing messages from senders it shouldn't, or storing one-time codes
- Any code path that sends data off the device
