import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SEED_BUDGETS, SEED_TRANSACTIONS } from '../shared/types.ts';
import { BackupManager } from './backupManager.ts';

function withTempBackupDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-backup-test-'));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('BackupManager creates startup backups automatically and isolates workspaces', () => {
  withTempBackupDir((dir) => {
    const manager = new BackupManager({ baseDir: dir, maxRetained: 5 });

    const startup = manager.createStartupBackups([
      {
        workspaceId: 'user_alice',
        transactions: SEED_TRANSACTIONS.slice(0, 3),
        budgets: SEED_BUDGETS.slice(0, 2),
      },
      {
        workspaceId: 'user_empty',
        transactions: [],
        budgets: [],
      },
    ]);

    assert.equal(startup.backedUpCount, 1);

    const aliceBackups = manager.listBackups('user_alice');
    assert.equal(aliceBackups.length, 1);
    assert.equal(aliceBackups[0].trigger, 'startup');
    assert.equal(aliceBackups[0].transactionCount, 3);
    assert.equal(aliceBackups[0].budgetCount, 2);

    // Other workspace cannot see or read Alice's backup
    assert.equal(manager.listBackups('user_bob').length, 0);
    assert.equal(manager.getBackup('user_bob', aliceBackups[0].id), null);

    // Alice can read full snapshot
    const full = manager.getBackup('user_alice', aliceBackups[0].id);
    assert.ok(full);
    assert.equal(full.transactions.length, 3);
    assert.equal(full.budgets.length, 2);
  });
});

test('BackupManager rejects path traversal backup IDs and supports safe deletion', () => {
  withTempBackupDir((dir) => {
    const manager = new BackupManager({ baseDir: dir });
    const meta = manager.createBackup('user_alice', {
      transactions: SEED_TRANSACTIONS.slice(0, 1),
      budgets: [],
      trigger: 'manual',
      note: '测试手动备份',
    });

    assert.equal(manager.getBackup('user_alice', '../etc/passwd'), null);
    assert.equal(manager.getBackup('user_alice', `${meta.id}.json`), null);
    assert.equal(manager.deleteBackup('user_alice', '../../outside'), false);

    assert.equal(manager.deleteBackup('user_alice', meta.id), true);
    assert.equal(manager.listBackups('user_alice').length, 0);
  });
});

test('BackupManager prunes old backups beyond maxRetained and deduplicates boot sync backups', () => {
  withTempBackupDir((dir) => {
    const manager = new BackupManager({ baseDir: dir, maxRetained: 3 });

    for (let i = 0; i < 5; i++) {
      manager.createBackup('user_alice', {
        transactions: SEED_TRANSACTIONS.slice(0, 1),
        budgets: [],
        trigger: 'manual',
        note: `backup-${i}`,
      });
    }

    assert.equal(manager.listBackups('user_alice').length, 3);

    // Boot auto-backup triggers only once per workspace per server boot
    const first = manager.ensureBootBackupForWorkspace(
      'user_charlie',
      SEED_TRANSACTIONS.slice(0, 2),
      SEED_BUDGETS.slice(0, 1),
    );
    const second = manager.ensureBootBackupForWorkspace(
      'user_charlie',
      SEED_TRANSACTIONS.slice(0, 2),
      SEED_BUDGETS.slice(0, 1),
    );
    assert.ok(first);
    assert.equal(first.trigger, 'startup');
    assert.equal(second, null);
  });
});
