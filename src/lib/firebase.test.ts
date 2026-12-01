import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatFirestoreErrorMessage,
  reportAndFormatFirestoreError,
  sanitizeErrorText,
  sanitizeFirestorePath,
} from './firestoreError.ts';

test('sanitizeFirestorePath and sanitizeErrorText redact UIDs and email addresses', () => {
  assert.equal(sanitizeFirestorePath('users/abc123UID_xyz'), 'users/[REDACTED_UID]');
  assert.equal(sanitizeFirestorePath('transactions/tx_001'), 'transactions/tx_001');
  assert.equal(sanitizeFirestorePath(null), null);

  assert.equal(
    sanitizeErrorText('Permission denied for user alice@example.com on document'),
    'Permission denied for user [REDACTED_EMAIL] on document',
  );
});

test('formatFirestoreErrorMessage produces clean Chinese messages without raw JSON or PII', () => {
  const permMsg = formatFirestoreErrorMessage(
    new Error('FirebaseError: Missing or insufficient permissions for user@example.com'),
    'write',
  );
  assert.match(permMsg, /权限校验未通过/);
  assert.doesNotMatch(permMsg, /user@example\.com/);

  const offlineMsg = formatFirestoreErrorMessage(
    new Error('Failed to get document because the client is offline.'),
    'get',
  );
  assert.match(offlineMsg, /暂时不可达/);
});

test('reportAndFormatFirestoreError logs sanitized metadata and throws user-safe error without email', () => {
  const logged: string[] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args.map((a) => String(a)).join(' '));
  };

  try {
    assert.throws(
      () =>
        reportAndFormatFirestoreError(
          new Error('Missing or insufficient permissions (secret.person@example.com)'),
          'create',
          'users/uid_sensitive_999',
          { signedIn: true, emailVerified: false },
        ),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.doesNotMatch(err.message, /secret\.person@example\.com/);
        assert.doesNotMatch(err.message, /uid_sensitive_999/);
        assert.match(err.message, /权限校验未通过/);
        return true;
      },
    );

    assert.equal(logged.length, 1);
    assert.doesNotMatch(logged[0], /secret\.person@example\.com/);
    assert.doesNotMatch(logged[0], /uid_sensitive_999/);
    assert.match(logged[0], /\[REDACTED_EMAIL\]/);
    assert.match(logged[0], /\[REDACTED_UID\]/);
  } finally {
    console.error = origError;
  }
});
