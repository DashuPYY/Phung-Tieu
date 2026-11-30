# Security Specification — 简账 LedgerMCP

## 1. Data Invariants
1. **Strict Owner Isolation**: Every document in `users`, `transactions`, `budgets`, and `apiKeys` belongs exclusively to a single authenticated, email-verified user (`request.auth.uid`). No user can read, list, create, update, or delete another user's records.
2. **PII Protection**: `users/{userId}` stores `email` and is readable/writable ONLY when `request.auth.uid == userId`. Collection-level `list` on `users` is explicitly denied.
3. **Strict Schema & Bounds**: Every string has bounded length matching `firebase-blueprint.json`, every numeric amount/limit is strictly positive and bounded (`<= 100000000`), and no shadow/unknown keys are allowed on create or update.
4. **Immutable Ownership & Timestamps**: `userId`/`uid` and `createdAt` can never change after creation. `createdAt` (on create) and `updatedAt` (on create/update) must equal `request.time`.
5. **Terminal State Locking**: Once an `apiKeys/{keyId}` document reaches `status == 'revoked'`, it can never be transitioned back to `'active'` or modified again.
6. **Path ID Hardening**: All single-document operations validate document IDs with `^[a-zA-Z0-9_\-]+$` and `<= 128` characters.

## 2. The Dirty Dozen Adversarial Payloads
1. **Identity Spoofing on Transaction Create**: Creating `/transactions/tx1` with `userId: "victim_uid"` while signed in as `"attacker_uid"` -> DENIED.
2. **Unverified Email Write**: Creating `/transactions/tx2` when `request.auth.token.email_verified == false` -> DENIED.
3. **Shadow / Ghost Field Injection**: Creating `/transactions/tx3` with extra field `isAdmin: true` -> DENIED (`hasOnly` check).
4. **Negative or Zero Amount**: Creating `/transactions/tx4` with `amount: -50` or `amount: 0` -> DENIED.
5. **Malformed Date Injection**: Creating `/transactions/tx5` with `occurredOn: "2026-13-99; DROP TABLE"` -> DENIED (regex check).
6. **Denial-of-Wallet Oversized Note**: Creating `/transactions/tx6` with 50KB `note` -> DENIED (`size() <= 240`).
7. **ID Poisoning**: Creating `/transactions/bad$id..123` with invalid characters -> DENIED (`isValidId`).
8. **Cross-User PII Read**: Reading `/users/victim_uid` as `"attacker_uid"` -> DENIED.
9. **Blanket Collection Scraping**: Listing `/transactions` without filtering `userId == request.auth.uid` -> DENIED (`allow list` enforces `resource.data.userId == request.auth.uid`).
10. **Immutable Field Tampering**: Updating `/transactions/tx1` to change `userId` or `createdAt` -> DENIED.
11. **Backdated Timestamp Spoofing**: Creating `/transactions/tx7` with client-supplied `createdAt != request.time` -> DENIED.
12. **Terminal State Resurrection**: Updating `/apiKeys/key1` from `status: "revoked"` back to `status: "active"` -> DENIED.
