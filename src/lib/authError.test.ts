import assert from 'node:assert/strict';
import test from 'node:test';
import { formatFirebaseAuthError, type BrowserLocationLike } from './authError.ts';

const baseLocation: BrowserLocationLike = {
  protocol: 'http:',
  hostname: 'localhost',
  port: '3000',
  pathname: '/',
  search: '',
  hash: '',
};

test('returns null when user closes or cancels Google sign-in popup', () => {
  assert.equal(
    formatFirebaseAuthError({ code: 'auth/popup-closed-by-user' }, baseLocation, 'proj-1'),
    null,
  );
  assert.equal(
    formatFirebaseAuthError({ code: 'auth/cancelled-popup-request' }, baseLocation, 'proj-1'),
    null,
  );
});

test('suggests switching to localhost when auth/unauthorized-domain occurs on 127.0.0.1 or 0.0.0.0', () => {
  const err = new Error('Firebase: Error (auth/unauthorized-domain).');
  const res = formatFirebaseAuthError(
    err,
    { ...baseLocation, hostname: '127.0.0.1', port: '3000', pathname: '/ledger' },
    'gen-lang-client-0804417309',
  );
  assert.ok(res);
  assert.match(res.message, /127\.0\.0\.1/);
  assert.match(res.message, /localhost:3000/);
  assert.equal(res.switchToLocalhostUrl, 'http://localhost:3000/ledger');
  assert.equal(
    res.consoleSettingsUrl,
    'https://console.firebase.google.com/project/gen-lang-client-0804417309/authentication/settings',
  );

  const resZero = formatFirebaseAuthError(
    { code: 'auth/unauthorized-domain' },
    { ...baseLocation, hostname: '0.0.0.0', port: '3000' },
    'gen-lang-client-0804417309',
  );
  assert.ok(resZero);
  assert.equal(resZero.switchToLocalhostUrl, 'http://localhost:3000/');
});

test('provides Firebase Console Authorized domains guidance for LAN IP or custom host', () => {
  const res = formatFirebaseAuthError(
    { code: 'auth/unauthorized-domain' },
    { ...baseLocation, hostname: '192.168.1.25', port: '3000' },
    'gen-lang-client-0804417309',
  );
  assert.ok(res);
  assert.match(res.message, /192\.168\.1\.25/);
  assert.match(res.message, /Authorized domains/);
  assert.equal(res.switchToLocalhostUrl, undefined);
  assert.equal(
    res.consoleSettingsUrl,
    'https://console.firebase.google.com/project/gen-lang-client-0804417309/authentication/settings',
  );
});

test('handles popup-blocked and network-request-failed errors', () => {
  const blocked = formatFirebaseAuthError(
    { code: 'auth/popup-blocked' },
    baseLocation,
    'proj-1',
  );
  assert.ok(blocked);
  assert.match(blocked.message, /弹窗/);

  const network = formatFirebaseAuthError(
    { code: 'auth/network-request-failed' },
    baseLocation,
    'proj-1',
  );
  assert.ok(network);
  assert.match(network.message, /网络/);
});
