# NEXOPS Firestore Security Specification

## 1. Access Model & Data Invariants
- All user data lives under `/users/{userId}` with strict owner isolation (`request.auth != null && request.auth.uid == userId`).
- Global default-deny catch-all rule (`match /{document=**} { allow read, write: if false; }`) blocks every unlisted collection or path.
- PII (`email`) is only readable by `isOwner(userId)` via single-document `get`; `list` and `delete` on `/users/{userId}` are forbidden.
- **Note on email verification:** NEXOPS intentionally allows immediate sign-in with any valid email/password account or Google Sign-In per product requirements. Therefore rules do not require `request.auth.token.email_verified == true` for owner-isolated workspace writes; users should enable email verification and review rules before broad multi-tenant sharing.
- **Immutable fields:** `uid` / `ownerId` and `createdAt` cannot be modified after creation. `role` and `accountStatus` cannot be escalated or modified by clients on `users/{userId}`.
- **Immutable audit collections:** `memoryLogs`, `agentMessages`, `riskAssessments`, `memoryReferences` forbid `update`; `activityLogs` forbids both `update` and `delete`.
- **Temporal integrity:** `createdAt == request.time` on `create` and `updatedAt == request.time` on `update`.
- **Query enforcement:** Every `allow list` verifies `existing().ownerId == request.auth.uid` so queries must scope to the authenticated owner.
- **Size & schema guards:** Every write passes a standalone `isValid[Entity]` validator with `hasAll` + `hasOnly` allowlists, type checks, enum checks, list bounds, and string length limits matching `firebase-blueprint.json`.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: `PERMISSION_DENIED`)
1. Unauthenticated read of `/users/alice/projects/p1`.
2. Cross-tenant read: Bob (`uid: bob`) reads `/users/alice/deployments/d1`.
3. Cross-tenant list without owner scope: Bob lists `/users/alice/incidents`.
4. Identity spoofing: Alice creates a project with `ownerId: "bob"`.
5. Privilege escalation on signup: Alice creates `/users/alice` with `role: "admin"`.
6. Privilege escalation on update: Alice updates `/users/alice` with `affectedKeys: ['role']`.
7. Shadow field injection: Alice creates a deployment with extra field `isVerified: true`.
8. Immutable field tampering: Alice updates a deployment changing `ownerId` or `createdAt`.
9. Audit log tampering: Alice updates or deletes an entry in `/users/alice/activityLogs/log1`.
10. Timestamp spoofing: Alice creates an incident with client timestamp `createdAt: 2020-01-01T00:00:00Z`.
11. Resource poisoning: Alice submits a 1.5KB document ID (`isValidId` fails) or a 10KB `summary` string (`size() <= 500` fails).
12. Invalid enum / numeric bounds: Alice creates a risk assessment with `riskScore: 999` or `riskCategory: "extreme"`.

## 3. Collections Secured
- `/users/{userId}`
- `/users/{userId}/projects/{projectId}`
- `/users/{userId}/deployments/{deploymentId}`
- `/users/{userId}/incidents/{incidentId}`
- `/users/{userId}/memoryLogs/{memoryLogId}`
- `/users/{userId}/agentMessages/{messageId}`
- `/users/{userId}/problemAnalyses/{analysisId}`
- `/users/{userId}/riskAssessments/{riskId}`
- `/users/{userId}/memoryReferences/{refId}`
- `/users/{userId}/activityLogs/{logId}`
