# NEXOPS Firestore Security Specification

## Data Invariants
1. Every document under `/users/{userId}` and its subcollections belongs exclusively to `request.auth.uid == userId`.
2. Users cannot read, list, create, update, or delete another user's profile, deployments, incidents, memory logs, or agent messages.
3. No API keys, tokens, or secrets are ever stored in Firestore documents; only non-secret preferences (`preferredGroqModel`, `hindsightBankId`).
4. All document IDs match `^[a-zA-Z0-9_\-]+$` and are at most 128 characters.
5. `ownerId`, `uid`, and `createdAt` are immutable after creation; timestamps match `request.time`.
6. Every string and list has explicit upper size bounds to prevent oversized writes.
7. Default-deny catch-all at the root of `match /databases/{database}/documents`.

## Adversarial Test Cases ("Dirty Dozen")
1. Unauthenticated read of `/users/alice` -> DENIED
2. Authenticated `bob` reading `/users/alice` -> DENIED
3. Authenticated `bob` listing `/users/alice/deployments` -> DENIED
4. `alice` creating deployment with `ownerId: "bob"` -> DENIED
5. `alice` creating deployment with unknown shadow field `isAdmin: true` -> DENIED
6. `alice` creating deployment with 200-char document ID -> DENIED
7. `alice` creating deployment with `status: "invalid_status"` -> DENIED
8. `alice` creating deployment with 20KB `failureLog` -> DENIED
9. `alice` updating deployment `ownerId` or `createdAt` -> DENIED
10. `alice` updating deployment with client-forged `updatedAt` != `request.time` -> DENIED
11. `alice` creating memoryLog with invalid operation `"delete"` -> DENIED
12. `alice` attempting to write to undeclared collection `/secrets/apiKeys` -> DENIED
