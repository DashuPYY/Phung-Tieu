import assert from 'node:assert/strict';
import test from 'node:test';
import { SandboxGuard } from './sandboxGuard.ts';

test('SandboxGuard limits sandbox session creation per IP within window and resets after expiry', () => {
  const guard = new SandboxGuard({
    maxSessionsPerIpPerHour: 2,
    windowMs: 10_000,
  });

  const t0 = 1_000_000;
  assert.equal(guard.checkSessionCreation('127.0.0.1', t0).ok, true);
  assert.equal(guard.checkSessionCreation('127.0.0.1', t0 + 100).ok, true);

  const blocked = guard.checkSessionCreation('127.0.0.1', t0 + 200);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.status, 429);
  }

  // Different IP is unaffected
  assert.equal(guard.checkSessionCreation('10.0.0.2', t0 + 200).ok, true);

  // Window passes -> allowed again
  assert.equal(guard.checkSessionCreation('127.0.0.1', t0 + 10_500).ok, true);
});

test('SandboxGuard enforces session and IP caps on sandbox AI calls while allowing signed-in workspaces', () => {
  const guard = new SandboxGuard({
    maxAiCallsPerSession: 2,
    maxAiCallsPerIpPerHour: 3,
    windowMs: 60_000,
  });

  const t0 = 2_000_000;

  // Signed-in user workspace is never throttled
  for (let i = 0; i < 10; i += 1) {
    assert.equal(guard.checkAiAccess('firebase_uid_123', '127.0.0.1', { now: t0 }).ok, true);
  }

  // Explicit disable flag blocks sandbox AI with 403
  const disabled = guard.checkAiAccess('sandbox_abc', '127.0.0.1', {
    disableSandboxAi: true,
    now: t0,
  });
  assert.equal(disabled.ok, false);
  if (!disabled.ok) {
    assert.equal(disabled.status, 403);
  }

  // Per-session limit (2 calls)
  assert.equal(guard.checkAiAccess('sandbox_s1', '127.0.0.1', { now: t0 }).ok, true);
  assert.equal(guard.checkAiAccess('sandbox_s1', '127.0.0.1', { now: t0 + 10 }).ok, true);
  const sessionBlocked = guard.checkAiAccess('sandbox_s1', '127.0.0.1', { now: t0 + 20 });
  assert.equal(sessionBlocked.ok, false);
  if (!sessionBlocked.ok) {
    assert.equal(sessionBlocked.status, 429);
  }

  // Creating a second sandbox session from same IP only allows 1 more call (IP cap = 3)
  assert.equal(guard.checkAiAccess('sandbox_s2', '127.0.0.1', { now: t0 + 30 }).ok, true);
  const ipBlocked = guard.checkAiAccess('sandbox_s2', '127.0.0.1', { now: t0 + 40 });
  assert.equal(ipBlocked.ok, false);
  if (!ipBlocked.ok) {
    assert.equal(ipBlocked.status, 429);
  }
});
