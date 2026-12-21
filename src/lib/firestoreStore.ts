import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import { buildSyntheticDemoData } from './demoData.ts';
import type {
  AccountStatus,
  ActivityLogRecord,
  AgentChatMessage,
  AuthProviderType,
  DeploymentRecord,
  EarlyWarningRecord,
  ExplanationMode,
  GroqModelId,
  IncidentRecord,
  MemoryLogRecord,
  MemoryReferenceRecord,
  MonitoringCheckRecord,
  NotificationPreferences,
  NotificationRecord,
  ProblemAnalysisRecord,
  ProjectRecord,
  RiskAssessmentRecord,
  ServiceIntegrationRecord,
  UserRole,
} from '../../shared/types.ts';

function toIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export interface UserProfileData {
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  authProvider?: AuthProviderType;
  googleProviderId?: string;
  emailVerified?: boolean;
  role: UserRole;
  accountStatus: AccountStatus;
  workspaceMode: 'demo' | 'live';
  demoSeeded: boolean;
  preferredGroqModel: GroqModelId;
  explanationMode: ExplanationMode;
  onboardingCompleted: boolean;
  hindsightBankId: string;
  notificationPrefs?: NotificationPreferences;
  createdAtIso?: string;
  lastLoginAtIso?: string;
}

export interface AuthProfileMeta {
  authProvider?: AuthProviderType;
  googleProviderId?: string;
  emailVerified?: boolean;
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName?: string,
  photoURL?: string,
  authMeta?: AuthProfileMeta
): Promise<UserProfileData> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const normalizedEmail = email.trim().toLowerCase().slice(0, 320);
  const safePhoto = photoURL ? photoURL.slice(0, 1000) : undefined;
  const safeGoogleId = authMeta?.googleProviderId ? authMeta.googleProviderId.slice(0, 128) : undefined;
  const verifiedFlag = authMeta?.emailVerified === true ? true : false;
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data();
      // Best-effort login sync without modifying immutable fields (uid, role, createdAt)
      const loginUpdates: Record<string, unknown> = {
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (displayName && displayName.trim() && displayName.trim() !== d.displayName) {
        loginUpdates.displayName = displayName.trim().slice(0, 120);
      }
      if (safePhoto && safePhoto !== d.photoURL) {
        loginUpdates.photoURL = safePhoto;
      }
      if (authMeta?.authProvider && authMeta.authProvider !== d.authProvider) {
        loginUpdates.authProvider = authMeta.authProvider;
      }
      if (safeGoogleId && safeGoogleId !== d.googleProviderId) {
        loginUpdates.googleProviderId = safeGoogleId;
      }
      if (authMeta?.emailVerified !== undefined && Boolean(authMeta.emailVerified) !== Boolean(d.emailVerified)) {
        loginUpdates.emailVerified = Boolean(authMeta.emailVerified);
      }
      await updateDoc(ref, loginUpdates).catch(() => {});

      const existingRole: UserRole =
        d.role === 'admin' ? 'admin' : d.role === 'member' ? 'member' : 'user';
      return {
        uid,
        email: String(d.email || normalizedEmail),
        displayName: displayName || (d.displayName ? String(d.displayName) : undefined),
        photoURL: safePhoto || (d.photoURL ? String(d.photoURL) : undefined),
        authProvider: (authMeta?.authProvider || d.authProvider || 'password') as AuthProviderType,
        googleProviderId: safeGoogleId || (d.googleProviderId ? String(d.googleProviderId) : undefined),
        emailVerified: authMeta?.emailVerified !== undefined ? Boolean(authMeta.emailVerified) : Boolean(d.emailVerified),
        role: existingRole,
        accountStatus: d.accountStatus === 'disabled' ? 'disabled' : 'active',
        workspaceMode: d.workspaceMode === 'live' ? 'live' : 'demo',
        demoSeeded: Boolean(d.demoSeeded),
        preferredGroqModel:
          d.preferredGroqModel === 'qwen/qwen3-32b' ? 'qwen/qwen3-32b' : 'openai/gpt-oss-120b',
        explanationMode: d.explanationMode === 'advanced' ? 'advanced' : 'beginner',
        onboardingCompleted: Boolean(d.onboardingCompleted),
        hindsightBankId:
          typeof d.hindsightBankId === 'string' && d.hindsightBankId.length >= 3
            ? d.hindsightBankId
            : 'nexops-pipeline-agent',
        notificationPrefs: d.notificationPrefs as NotificationPreferences | undefined,
        createdAtIso: d.createdAt ? toIso(d.createdAt) : undefined,
        lastLoginAtIso: d.lastLoginAt ? toIso(d.lastLoginAt) : new Date().toISOString(),
      };
    }

    const profile: UserProfileData = {
      uid,
      email: normalizedEmail,
      displayName: (displayName?.trim() || normalizedEmail.split('@')[0] || 'Engineer').slice(0, 120),
      photoURL: safePhoto,
      authProvider: authMeta?.authProvider || 'password',
      googleProviderId: safeGoogleId,
      emailVerified: verifiedFlag,
      role: 'user',
      accountStatus: 'active',
      workspaceMode: 'live',
      demoSeeded: false,
      preferredGroqModel: 'openai/gpt-oss-120b',
      explanationMode: 'beginner',
      onboardingCompleted: false,
      hindsightBankId: 'nexops-pipeline-agent',
    };

    const payload: Record<string, unknown> = {
      uid: profile.uid,
      email: profile.email,
      displayName: profile.displayName,
      authProvider: profile.authProvider,
      emailVerified: profile.emailVerified,
      role: profile.role,
      accountStatus: profile.accountStatus,
      workspaceMode: profile.workspaceMode,
      demoSeeded: profile.demoSeeded,
      preferredGroqModel: profile.preferredGroqModel,
      explanationMode: profile.explanationMode,
      onboardingCompleted: profile.onboardingCompleted,
      hindsightBankId: profile.hindsightBankId,
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (profile.photoURL) payload.photoURL = profile.photoURL;
    if (profile.googleProviderId) payload.googleProviderId = profile.googleProviderId;

    await setDoc(ref, payload);
    const nowIso = new Date().toISOString();
    return { ...profile, createdAtIso: nowIso, lastLoginAtIso: nowIso };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: Partial<
    Pick<
      UserProfileData,
      | 'preferredGroqModel'
      | 'hindsightBankId'
      | 'workspaceMode'
      | 'demoSeeded'
      | 'displayName'
      | 'explanationMode'
      | 'onboardingCompleted'
      | 'notificationPrefs'
    >
  >
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.preferredGroqModel !== undefined) clean.preferredGroqModel = updates.preferredGroqModel;
    if (updates.hindsightBankId !== undefined) clean.hindsightBankId = updates.hindsightBankId.slice(0, 64);
    if (updates.workspaceMode !== undefined) clean.workspaceMode = updates.workspaceMode;
    if (updates.demoSeeded !== undefined) clean.demoSeeded = Boolean(updates.demoSeeded);
    if (updates.displayName !== undefined) clean.displayName = updates.displayName.slice(0, 120);
    if (updates.explanationMode !== undefined) clean.explanationMode = updates.explanationMode;
    if (updates.onboardingCompleted !== undefined) {
      clean.onboardingCompleted = Boolean(updates.onboardingCompleted);
    }
    if (updates.notificationPrefs !== undefined) {
      clean.notificationPrefs = {
        emailEnabled: Boolean(updates.notificationPrefs.emailEnabled),
        browserEnabled: Boolean(updates.notificationPrefs.browserEnabled),
        mobilePushEnabled: Boolean(updates.notificationPrefs.mobilePushEnabled),
        ...(updates.notificationPrefs.notifyEmail
          ? { notifyEmail: updates.notificationPrefs.notifyEmail.trim().slice(0, 320) }
          : {}),
        minSeverity: updates.notificationPrefs.minSeverity,
        cooldownMinutes: Math.max(5, Math.min(1440, Math.round(updates.notificationPrefs.cooldownMinutes || 60))),
        notifyOnRecovery: Boolean(updates.notificationPrefs.notifyOnRecovery),
      };
    }
    await updateDoc(doc(db, 'users', uid), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Projects CRUD ---
export async function loadProjects(uid: string): Promise<ProjectRecord[]> {
  const path = `users/${uid}/projects`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        name: String(data.name || ''),
        repositoryUrl: data.repositoryUrl ? String(data.repositoryUrl) : undefined,
        description: data.description ? String(data.description) : undefined,
        defaultEnvironment: data.defaultEnvironment as ProjectRecord['defaultEnvironment'],
        createdAtIso: toIso(data.createdAt),
        updatedAtIso: toIso(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createProject(
  uid: string,
  payload: Omit<ProjectRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
): Promise<string> {
  const path = `users/${uid}/projects`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      name: payload.name.trim().slice(0, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (payload.repositoryUrl?.trim()) clean.repositoryUrl = payload.repositoryUrl.trim().slice(0, 500);
    if (payload.description?.trim()) clean.description = payload.description.trim().slice(0, 1000);
    if (payload.defaultEnvironment) clean.defaultEnvironment = payload.defaultEnvironment;
    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateProject(
  uid: string,
  id: string,
  updates: Partial<Pick<ProjectRecord, 'name' | 'repositoryUrl' | 'description' | 'defaultEnvironment'>>
): Promise<void> {
  const path = `users/${uid}/projects/${id}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) clean.name = updates.name.trim().slice(0, 120);
    if (updates.repositoryUrl !== undefined) clean.repositoryUrl = updates.repositoryUrl.trim().slice(0, 500);
    if (updates.description !== undefined) clean.description = updates.description.trim().slice(0, 1000);
    if (updates.defaultEnvironment !== undefined) clean.defaultEnvironment = updates.defaultEnvironment;
    await updateDoc(doc(db, path), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteProject(uid: string, id: string): Promise<void> {
  const path = `users/${uid}/projects/${id}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Deployments CRUD ---
export async function loadDeployments(uid: string): Promise<DeploymentRecord[]> {
  const path = `users/${uid}/deployments`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        projectId: data.projectId ? String(data.projectId) : undefined,
        service: String(data.service || ''),
        version: String(data.version || ''),
        environment: (data.environment || 'production') as DeploymentRecord['environment'],
        status: (data.status || 'planned') as DeploymentRecord['status'],
        branch: data.branch ? String(data.branch) : undefined,
        commitRef: data.commitRef ? String(data.commitRef) : undefined,
        buildInfo: data.buildInfo ? String(data.buildInfo) : undefined,
        infraChanges: data.infraChanges ? String(data.infraChanges) : undefined,
        configChanges: data.configChanges ? String(data.configChanges) : undefined,
        summary: data.summary ? String(data.summary) : undefined,
        failureLog: data.failureLog ? String(data.failureLog) : undefined,
        errorMessage: data.errorMessage ? String(data.errorMessage) : undefined,
        rootCause: data.rootCause ? String(data.rootCause) : undefined,
        resolution: data.resolution ? String(data.resolution) : undefined,
        preventiveActions: Array.isArray(data.preventiveActions) ? data.preventiveActions : undefined,
        stages: Array.isArray(data.stages) ? data.stages : undefined,
        riskScore: typeof data.riskScore === 'number' ? data.riskScore : undefined,
        riskLevel: data.riskLevel as DeploymentRecord['riskLevel'],
        isSynthetic: Boolean(data.isSynthetic),
        retainedInHindsight: Boolean(data.retainedInHindsight),
        hindsightDocumentId: data.hindsightDocumentId ? String(data.hindsightDocumentId) : undefined,
        deployedBy: data.deployedBy ? String(data.deployedBy) : undefined,
        createdAtIso: toIso(data.createdAt),
        updatedAtIso: toIso(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createDeployment(
  uid: string,
  payload: Omit<DeploymentRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
): Promise<string> {
  const path = `users/${uid}/deployments`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      service: payload.service.trim().slice(0, 100),
      version: payload.version.trim().slice(0, 64),
      environment: payload.environment,
      status: payload.status,
      isSynthetic: Boolean(payload.isSynthetic),
      retainedInHindsight: Boolean(payload.retainedInHindsight),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (payload.projectId) clean.projectId = payload.projectId.slice(0, 128);
    if (payload.branch) clean.branch = payload.branch.slice(0, 120);
    if (payload.commitRef) clean.commitRef = payload.commitRef.slice(0, 80);
    if (payload.buildInfo) clean.buildInfo = payload.buildInfo.slice(0, 1000);
    if (payload.infraChanges) clean.infraChanges = payload.infraChanges.slice(0, 2000);
    if (payload.configChanges) clean.configChanges = payload.configChanges.slice(0, 2000);
    if (payload.summary) clean.summary = payload.summary.slice(0, 500);
    if (payload.failureLog) clean.failureLog = payload.failureLog.slice(0, 8000);
    if (payload.errorMessage) clean.errorMessage = payload.errorMessage.slice(0, 1000);
    if (payload.rootCause) clean.rootCause = payload.rootCause.slice(0, 2000);
    if (payload.resolution) clean.resolution = payload.resolution.slice(0, 2000);
    if (payload.preventiveActions?.length) clean.preventiveActions = payload.preventiveActions.slice(0, 10);
    if (payload.stages?.length) clean.stages = payload.stages.slice(0, 6);
    if (typeof payload.riskScore === 'number') clean.riskScore = Math.max(0, Math.min(100, payload.riskScore));
    if (payload.riskLevel) clean.riskLevel = payload.riskLevel;
    if (payload.hindsightDocumentId) clean.hindsightDocumentId = payload.hindsightDocumentId.slice(0, 128);
    if (payload.deployedBy) clean.deployedBy = payload.deployedBy.slice(0, 120);

    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateDeployment(
  uid: string,
  id: string,
  updates: Partial<DeploymentRecord>
): Promise<void> {
  const path = `users/${uid}/deployments/${id}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    const allowed: Array<keyof DeploymentRecord> = [
      'projectId',
      'branch',
      'commitRef',
      'buildInfo',
      'status',
      'stages',
      'failureLog',
      'errorMessage',
      'rootCause',
      'resolution',
      'preventiveActions',
      'riskScore',
      'riskLevel',
      'retainedInHindsight',
      'hindsightDocumentId',
      'infraChanges',
      'configChanges',
      'summary',
    ];
    for (const key of allowed) {
      if (updates[key] !== undefined) {
        const val = updates[key];
        clean[key] =
          key === 'riskScore' && typeof val === 'number'
            ? Math.max(0, Math.min(100, val))
            : val;
      }
    }
    await updateDoc(doc(db, path), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteDeployment(uid: string, id: string): Promise<void> {
  const path = `users/${uid}/deployments/${id}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Incidents CRUD ---
export async function loadIncidents(uid: string): Promise<IncidentRecord[]> {
  const path = `users/${uid}/incidents`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        projectId: data.projectId ? String(data.projectId) : undefined,
        deploymentId: data.deploymentId ? String(data.deploymentId) : undefined,
        service: String(data.service || ''),
        version: data.version ? String(data.version) : undefined,
        environment: (data.environment || 'production') as IncidentRecord['environment'],
        severity: (data.severity || 'medium') as IncidentRecord['severity'],
        status: (data.status || (data.resolution ? 'resolved' : 'open')) as IncidentRecord['status'],
        title: String(data.title || ''),
        description: data.description ? String(data.description) : undefined,
        errorSummary: data.errorSummary ? String(data.errorSummary) : undefined,
        rootCause: data.rootCause ? String(data.rootCause) : undefined,
        impact: data.impact ? String(data.impact) : undefined,
        resolution: data.resolution ? String(data.resolution) : undefined,
        lessonsLearned: data.lessonsLearned ? String(data.lessonsLearned) : undefined,
        preventionRecommendations: Array.isArray(data.preventionRecommendations)
          ? data.preventionRecommendations
          : undefined,
        affectedServices: Array.isArray(data.affectedServices) ? data.affectedServices : undefined,
        timeline: Array.isArray(data.timeline) ? data.timeline : undefined,
        evidence: data.evidence ? String(data.evidence) : undefined,
        isSynthetic: Boolean(data.isSynthetic),
        retainedInHindsight: Boolean(data.retainedInHindsight),
        hindsightDocumentId: data.hindsightDocumentId ? String(data.hindsightDocumentId) : undefined,
        createdAtIso: toIso(data.createdAt),
        updatedAtIso: toIso(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createIncident(
  uid: string,
  payload: Omit<IncidentRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
): Promise<string> {
  const path = `users/${uid}/incidents`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      service: payload.service.trim().slice(0, 100),
      environment: payload.environment,
      severity: payload.severity,
      status: payload.status || (payload.resolution ? 'resolved' : 'open'),
      title: payload.title.trim().slice(0, 200),
      isSynthetic: Boolean(payload.isSynthetic),
      retainedInHindsight: Boolean(payload.retainedInHindsight),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (payload.projectId) clean.projectId = payload.projectId.slice(0, 128);
    if (payload.deploymentId) clean.deploymentId = payload.deploymentId.slice(0, 128);
    if (payload.version) clean.version = payload.version.slice(0, 64);
    if (payload.description) clean.description = payload.description.slice(0, 2000);
    if (payload.errorSummary) clean.errorSummary = payload.errorSummary.slice(0, 1500);
    if (payload.rootCause) clean.rootCause = payload.rootCause.slice(0, 2000);
    if (payload.impact) clean.impact = payload.impact.slice(0, 1500);
    if (payload.resolution) clean.resolution = payload.resolution.slice(0, 2000);
    if (payload.lessonsLearned) clean.lessonsLearned = payload.lessonsLearned.slice(0, 2000);
    if (payload.preventionRecommendations?.length) {
      clean.preventionRecommendations = payload.preventionRecommendations.slice(0, 12);
    }
    if (payload.affectedServices?.length) clean.affectedServices = payload.affectedServices.slice(0, 12);
    if (payload.timeline?.length) clean.timeline = payload.timeline.slice(0, 15);
    if (payload.evidence) clean.evidence = payload.evidence.slice(0, 3000);
    if (payload.hindsightDocumentId) clean.hindsightDocumentId = payload.hindsightDocumentId.slice(0, 128);

    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateIncident(
  uid: string,
  id: string,
  updates: Partial<IncidentRecord>
): Promise<void> {
  const path = `users/${uid}/incidents/${id}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    const allowed: Array<keyof IncidentRecord> = [
      'projectId',
      'severity',
      'status',
      'title',
      'description',
      'errorSummary',
      'rootCause',
      'impact',
      'resolution',
      'lessonsLearned',
      'preventionRecommendations',
      'affectedServices',
      'timeline',
      'evidence',
      'retainedInHindsight',
      'hindsightDocumentId',
    ];
    for (const key of allowed) {
      if (updates[key] !== undefined) clean[key] = updates[key];
    }
    await updateDoc(doc(db, path), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteIncident(uid: string, id: string): Promise<void> {
  const path = `users/${uid}/incidents/${id}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Memory Logs ---
export async function loadMemoryLogs(uid: string): Promise<MemoryLogRecord[]> {
  const path = `users/${uid}/memoryLogs`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(80)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        projectId: data.projectId ? String(data.projectId) : undefined,
        operation: (data.operation || 'retain') as MemoryLogRecord['operation'],
        bankId: String(data.bankId || 'nexops-pipeline-agent'),
        source: (data.source || 'local-demo') as MemoryLogRecord['source'],
        service: data.service ? String(data.service) : undefined,
        version: data.version ? String(data.version) : undefined,
        environment: data.environment ? String(data.environment) : undefined,
        summary: String(data.summary || ''),
        content: data.content ? String(data.content) : undefined,
        rootCause: data.rootCause ? String(data.rootCause) : undefined,
        resolution: data.resolution ? String(data.resolution) : undefined,
        tags: Array.isArray(data.tags) ? data.tags : undefined,
        deploymentId: data.deploymentId ? String(data.deploymentId) : undefined,
        incidentId: data.incidentId ? String(data.incidentId) : undefined,
        hindsightDocumentId: data.hindsightDocumentId ? String(data.hindsightDocumentId) : undefined,
        latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : undefined,
        isSynthetic: Boolean(data.isSynthetic),
        createdAtIso: toIso(data.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createMemoryLog(
  uid: string,
  payload: Omit<MemoryLogRecord, 'id' | 'ownerId' | 'createdAtIso'>
): Promise<string> {
  const path = `users/${uid}/memoryLogs`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      operation: payload.operation,
      bankId: payload.bankId.slice(0, 64),
      source: payload.source,
      summary: payload.summary.slice(0, 1000),
      isSynthetic: Boolean(payload.isSynthetic),
      createdAt: serverTimestamp(),
    };
    if (payload.projectId) clean.projectId = payload.projectId.slice(0, 128);
    if (payload.service) clean.service = payload.service.slice(0, 100);
    if (payload.version) clean.version = payload.version.slice(0, 64);
    if (payload.environment) clean.environment = payload.environment.slice(0, 40);
    if (payload.content) clean.content = payload.content.slice(0, 6000);
    if (payload.rootCause) clean.rootCause = payload.rootCause.slice(0, 2000);
    if (payload.resolution) clean.resolution = payload.resolution.slice(0, 2000);
    if (payload.tags?.length) clean.tags = payload.tags.slice(0, 12);
    if (payload.deploymentId) clean.deploymentId = payload.deploymentId.slice(0, 128);
    if (payload.incidentId) clean.incidentId = payload.incidentId.slice(0, 128);
    if (payload.hindsightDocumentId) clean.hindsightDocumentId = payload.hindsightDocumentId.slice(0, 128);
    if (typeof payload.latencyMs === 'number') clean.latencyMs = Math.max(0, Math.min(120000, payload.latencyMs));

    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// --- Memory References ---
export async function loadMemoryReferences(uid: string): Promise<MemoryReferenceRecord[]> {
  const path = `users/${uid}/memoryReferences`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        userId: String(data.userId || data.ownerId),
        projectId: data.projectId ? String(data.projectId) : undefined,
        incidentId: data.incidentId ? String(data.incidentId) : undefined,
        deploymentId: data.deploymentId ? String(data.deploymentId) : undefined,
        analysisId: data.analysisId ? String(data.analysisId) : undefined,
        hindsightBankId: String(data.hindsightBankId || 'nexops-pipeline-agent'),
        hindsightDocumentId: data.hindsightDocumentId ? String(data.hindsightDocumentId) : undefined,
        memoryCategory: (data.memoryCategory || 'manual') as MemoryReferenceRecord['memoryCategory'],
        source: (data.source || 'local-demo') as MemoryReferenceRecord['source'],
        summary: String(data.summary || ''),
        createdAtIso: toIso(data.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createMemoryReference(
  uid: string,
  payload: Omit<MemoryReferenceRecord, 'id' | 'ownerId' | 'userId' | 'createdAtIso'>
): Promise<string> {
  const path = `users/${uid}/memoryReferences`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      userId: uid,
      hindsightBankId: payload.hindsightBankId.slice(0, 64),
      memoryCategory: payload.memoryCategory,
      source: payload.source,
      summary: payload.summary.slice(0, 500),
      createdAt: serverTimestamp(),
    };
    if (payload.projectId) clean.projectId = payload.projectId.slice(0, 128);
    if (payload.incidentId) clean.incidentId = payload.incidentId.slice(0, 128);
    if (payload.deploymentId) clean.deploymentId = payload.deploymentId.slice(0, 128);
    if (payload.analysisId) clean.analysisId = payload.analysisId.slice(0, 128);
    if (payload.hindsightDocumentId) clean.hindsightDocumentId = payload.hindsightDocumentId.slice(0, 128);
    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// --- Risk Assessments ---
export async function loadRiskAssessments(uid: string): Promise<RiskAssessmentRecord[]> {
  const path = `users/${uid}/riskAssessments`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        projectId: data.projectId ? String(data.projectId) : undefined,
        deploymentId: data.deploymentId ? String(data.deploymentId) : undefined,
        service: String(data.service || ''),
        version: String(data.version || ''),
        environment: (data.environment || 'production') as RiskAssessmentRecord['environment'],
        riskScore: typeof data.riskScore === 'number' ? data.riskScore : 0,
        riskCategory: (data.riskCategory || 'low') as RiskAssessmentRecord['riskCategory'],
        identifiedRisks: Array.isArray(data.identifiedRisks) ? data.identifiedRisks.map(String) : [],
        mitigationRecommendations: Array.isArray(data.mitigationRecommendations)
          ? data.mitigationRecommendations.map(String)
          : [],
        calculationBreakdown: Array.isArray(data.calculationBreakdown)
          ? (data.calculationBreakdown as RiskAssessmentRecord['calculationBreakdown'])
          : undefined,
        limitedAssessment: Boolean(data.limitedAssessment),
        aiProvider: data.aiProvider === 'groq' ? 'groq' : 'deterministic-fallback',
        modelUsed: data.modelUsed ? String(data.modelUsed) : undefined,
        memorySource: (data.memorySource || 'local-demo') as RiskAssessmentRecord['memorySource'],
        memoryUsedCount: typeof data.memoryUsedCount === 'number' ? data.memoryUsedCount : 0,
        headline: String(data.headline || ''),
        createdAtIso: toIso(data.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createRiskAssessment(
  uid: string,
  payload: Omit<RiskAssessmentRecord, 'id' | 'ownerId' | 'createdAtIso'>
): Promise<string> {
  const path = `users/${uid}/riskAssessments`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      service: payload.service.slice(0, 100),
      version: payload.version.slice(0, 64),
      environment: payload.environment,
      riskScore: Math.max(0, Math.min(100, payload.riskScore)),
      riskCategory: payload.riskCategory,
      identifiedRisks: payload.identifiedRisks.slice(0, 12),
      mitigationRecommendations: payload.mitigationRecommendations.slice(0, 10),
      limitedAssessment: Boolean(payload.limitedAssessment),
      aiProvider: payload.aiProvider,
      memorySource: payload.memorySource,
      memoryUsedCount: Math.max(0, Math.min(100, payload.memoryUsedCount || 0)),
      headline: payload.headline.slice(0, 240),
      createdAt: serverTimestamp(),
    };
    if (payload.projectId) clean.projectId = payload.projectId.slice(0, 128);
    if (payload.deploymentId) clean.deploymentId = payload.deploymentId.slice(0, 128);
    if (payload.modelUsed) clean.modelUsed = payload.modelUsed.slice(0, 120);
    if (payload.calculationBreakdown?.length) {
      clean.calculationBreakdown = payload.calculationBreakdown.slice(0, 12);
    }
    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// --- Activity Logs ---
export async function loadActivityLogs(uid: string): Promise<ActivityLogRecord[]> {
  const path = `users/${uid}/activityLogs`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        userId: String(data.userId || data.ownerId),
        action: String(data.action || ''),
        resource: String(data.resource || ''),
        resourceId: data.resourceId ? String(data.resourceId) : undefined,
        status: (data.status || 'ok') as ActivityLogRecord['status'],
        detail: data.detail ? String(data.detail) : undefined,
        createdAtIso: toIso(data.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function logActivity(
  uid: string,
  payload: Omit<ActivityLogRecord, 'id' | 'ownerId' | 'userId' | 'createdAtIso'>
): Promise<void> {
  const path = `users/${uid}/activityLogs`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      userId: uid,
      action: payload.action.slice(0, 80),
      resource: payload.resource.slice(0, 80),
      status: payload.status,
      createdAt: serverTimestamp(),
    };
    if (payload.resourceId) clean.resourceId = payload.resourceId.slice(0, 128);
    if (payload.detail) clean.detail = payload.detail.slice(0, 400);
    await addDoc(collection(db, path), clean);
  } catch {
    // Non-blocking audit trail write — never break primary UX flow
  }
}

// --- Agent Messages ---
export async function loadAgentMessages(uid: string): Promise<AgentChatMessage[]> {
  const path = `users/${uid}/agentMessages`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'asc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        role: data.role === 'user' ? 'user' : 'assistant',
        content: String(data.content || ''),
        modelUsed: data.modelUsed ? String(data.modelUsed) : undefined,
        source: data.source ? String(data.source) : undefined,
        createdAtIso: toIso(data.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createAgentMessage(
  uid: string,
  payload: Pick<AgentChatMessage, 'role' | 'content' | 'modelUsed' | 'source'>
): Promise<string> {
  const path = `users/${uid}/agentMessages`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      role: payload.role,
      content: payload.content.slice(0, 8000),
      createdAt: serverTimestamp(),
    };
    if (payload.modelUsed) clean.modelUsed = payload.modelUsed.slice(0, 120);
    if (payload.source) clean.source = payload.source.slice(0, 64);

    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// --- Synthetic Demo Seeding ---
export async function seedSyntheticDemoWorkspace(uid: string, bankId: string): Promise<void> {
  const seed = buildSyntheticDemoData(bankId);
  const batch = writeBatch(db);

  for (const dep of seed.deployments) {
    const ref = doc(collection(db, `users/${uid}/deployments`));
    batch.set(ref, {
      ownerId: uid,
      ...dep,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const inc of seed.incidents) {
    const ref = doc(collection(db, `users/${uid}/incidents`));
    batch.set(ref, {
      ownerId: uid,
      status: inc.resolution ? 'resolved' : 'open',
      ...inc,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const mem of seed.memoryLogs) {
    const ref = doc(collection(db, `users/${uid}/memoryLogs`));
    batch.set(ref, {
      ownerId: uid,
      ...mem,
      createdAt: serverTimestamp(),
    });
  }

  batch.update(doc(db, 'users', uid), {
    demoSeeded: true,
    workspaceMode: 'demo',
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }
}

export async function clearSyntheticDemoData(uid: string): Promise<void> {
  const targets = ['deployments', 'incidents', 'memoryLogs'] as const;
  for (const colName of targets) {
    const path = `users/${uid}/${colName}`;
    try {
      const q = query(
        collection(db, path),
        where('ownerId', '==', uid),
        where('isSynthetic', '==', true),
        limit(80)
      );
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        await deleteDoc(doc(db, path, d.id));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }
  await updateUserPreferences(uid, { demoSeeded: false, workspaceMode: 'live' });
}

// --- Problem Analyses CRUD ---
export async function loadProblemAnalyses(uid: string): Promise<ProblemAnalysisRecord[]> {
  const path = `users/${uid}/problemAnalyses`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        projectId: data.projectId ? String(data.projectId) : undefined,
        title: String(data.title || 'Saved Analysis'),
        problemSummary: String(data.problemSummary || ''),
        severity: (data.severity || 'medium') as ProblemAnalysisRecord['severity'],
        isDevOpsRelated: Boolean(data.isDevOpsRelated),
        domainLabel: String(data.domainLabel || 'General'),
        sections: (data.sections || {
          whatIsTheProblem: '',
          whyDoesItHappen: '',
          whereDoesItHappen: '',
          whatIsTheImpact: '',
          rootCauseSummary: '',
          confirmedEvidence: [],
          possibleCauses: [],
          assumptionsAndGaps: [],
          howCanItBeSolved: [],
          howCanItBePrevented: [],
          howDoesNexopsHelp: '',
        }) as ProblemAnalysisRecord['sections'],
        devopsDetails: data.devopsDetails as ProblemAnalysisRecord['devopsDetails'],
        beginnerExplanation: data.beginnerExplanation as ProblemAnalysisRecord['beginnerExplanation'],
        advancedExplanation: data.advancedExplanation as ProblemAnalysisRecord['advancedExplanation'],
        explanationModeUsed: data.explanationModeUsed === 'advanced' ? 'advanced' : 'beginner',
        githubReport: data.githubReport as ProblemAnalysisRecord['githubReport'],
        sourceMeta: (data.sourceMeta || {
          inputTypes: ['text'],
          fetchStatus: 'not_requested',
          extractedCharCount: 0,
        }) as ProblemAnalysisRecord['sourceMeta'],
        relatedMemories: Array.isArray(data.relatedMemories)
          ? (data.relatedMemories as ProblemAnalysisRecord['relatedMemories'])
          : [],
        memoryRelevanceNotes: Array.isArray(data.memoryRelevanceNotes)
          ? (data.memoryRelevanceNotes as ProblemAnalysisRecord['memoryRelevanceNotes'])
          : [],
        memorySource: (data.memorySource || 'local-demo') as ProblemAnalysisRecord['memorySource'],
        aiProvider: data.aiProvider === 'groq' ? 'groq' : 'deterministic-fallback',
        modelUsed: data.modelUsed ? String(data.modelUsed) : undefined,
        limitations: Array.isArray(data.limitations) ? data.limitations.map(String) : [],
        suggestedService: data.suggestedService ? String(data.suggestedService) : undefined,
        suggestedTags: Array.isArray(data.suggestedTags) ? data.suggestedTags.map(String) : [],
        generatedAtIso: data.generatedAtIso ? String(data.generatedAtIso) : toIso(data.createdAt),
        submittedUrl: data.submittedUrl ? String(data.submittedUrl) : undefined,
        submittedGithubUrl: data.submittedGithubUrl ? String(data.submittedGithubUrl) : undefined,
        submittedTextPreview: data.submittedTextPreview ? String(data.submittedTextPreview) : undefined,
        submittedErrorLogPreview: data.submittedErrorLogPreview
          ? String(data.submittedErrorLogPreview)
          : undefined,
        retainedInHindsight: Boolean(data.retainedInHindsight),
        hindsightDocumentId: data.hindsightDocumentId ? String(data.hindsightDocumentId) : undefined,
        createdAtIso: toIso(data.createdAt),
        updatedAtIso: toIso(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createProblemAnalysis(
  uid: string,
  payload: Omit<ProblemAnalysisRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
): Promise<string> {
  const path = `users/${uid}/problemAnalyses`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      title: payload.title.slice(0, 160),
      problemSummary: payload.problemSummary.slice(0, 1000),
      severity: payload.severity,
      isDevOpsRelated: Boolean(payload.isDevOpsRelated),
      domainLabel: payload.domainLabel.slice(0, 80),
      sections: payload.sections,
      sourceMeta: payload.sourceMeta,
      relatedMemories: payload.relatedMemories.slice(0, 6),
      memoryRelevanceNotes: payload.memoryRelevanceNotes.slice(0, 6),
      memorySource: payload.memorySource,
      aiProvider: payload.aiProvider,
      limitations: payload.limitations.slice(0, 8),
      suggestedTags: payload.suggestedTags.slice(0, 8),
      generatedAtIso: payload.generatedAtIso,
      retainedInHindsight: Boolean(payload.retainedInHindsight),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (payload.projectId) clean.projectId = payload.projectId.slice(0, 128);
    if (payload.beginnerExplanation) clean.beginnerExplanation = payload.beginnerExplanation;
    if (payload.advancedExplanation) clean.advancedExplanation = payload.advancedExplanation;
    if (payload.explanationModeUsed) clean.explanationModeUsed = payload.explanationModeUsed;
    if (payload.devopsDetails) clean.devopsDetails = payload.devopsDetails;
    if (payload.githubReport) {
      clean.githubReport = {
        ...payload.githubReport,
        treeSample: payload.githubReport.treeSample.slice(0, 20),
        dependencyHighlights: payload.githubReport.dependencyHighlights.slice(0, 12),
      };
    }
    if (payload.modelUsed) clean.modelUsed = payload.modelUsed.slice(0, 120);
    if (payload.suggestedService) clean.suggestedService = payload.suggestedService.slice(0, 100);
    if (payload.submittedUrl) clean.submittedUrl = payload.submittedUrl.slice(0, 2000);
    if (payload.submittedGithubUrl) clean.submittedGithubUrl = payload.submittedGithubUrl.slice(0, 2000);
    if (payload.submittedTextPreview) clean.submittedTextPreview = payload.submittedTextPreview.slice(0, 1000);
    if (payload.submittedErrorLogPreview) {
      clean.submittedErrorLogPreview = payload.submittedErrorLogPreview.slice(0, 1000);
    }
    if (payload.hindsightDocumentId) clean.hindsightDocumentId = payload.hindsightDocumentId.slice(0, 128);

    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateProblemAnalysis(
  uid: string,
  id: string,
  updates: Partial<Pick<ProblemAnalysisRecord, 'projectId' | 'retainedInHindsight' | 'hindsightDocumentId'>>
): Promise<void> {
  const path = `users/${uid}/problemAnalyses/${id}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.projectId !== undefined) clean.projectId = updates.projectId.slice(0, 128);
    if (updates.retainedInHindsight !== undefined) {
      clean.retainedInHindsight = Boolean(updates.retainedInHindsight);
    }
    if (updates.hindsightDocumentId !== undefined) {
      clean.hindsightDocumentId = updates.hindsightDocumentId.slice(0, 128);
    }
    await updateDoc(doc(db, path), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteProblemAnalysis(uid: string, id: string): Promise<void> {
  const path = `users/${uid}/problemAnalyses/${id}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ============================================================================
// Universal Service Integrations, Monitoring Checks, Early Warnings & Alerts
// ============================================================================

export async function loadServiceIntegrations(uid: string): Promise<ServiceIntegrationRecord[]> {
  const path = `users/${uid}/integrations`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        provider: data.provider as ServiceIntegrationRecord['provider'],
        label: String(data.label || ''),
        target: String(data.target || ''),
        status: (data.status || 'disconnected') as ServiceIntegrationRecord['status'],
        monitoringEnabled: Boolean(data.monitoringEnabled),
        intervalMinutes: (data.intervalMinutes || 60) as ServiceIntegrationRecord['intervalMinutes'],
        permissionsGranted: Array.isArray(data.permissionsGranted)
          ? data.permissionsGranted.map(String)
          : undefined,
        lastVerifiedAtIso: data.lastVerifiedAtIso ? String(data.lastVerifiedAtIso) : undefined,
        lastCheckedAtIso: data.lastCheckedAtIso ? String(data.lastCheckedAtIso) : undefined,
        lastStatusCode: typeof data.lastStatusCode === 'number' ? data.lastStatusCode : undefined,
        lastLatencyMs: typeof data.lastLatencyMs === 'number' ? data.lastLatencyMs : undefined,
        lastSslDaysRemaining:
          typeof data.lastSslDaysRemaining === 'number' ? data.lastSslDaysRemaining : undefined,
        lastError: data.lastError ? String(data.lastError) : undefined,
        dataOrigin: (data.dataOrigin || 'unavailable') as ServiceIntegrationRecord['dataOrigin'],
        hasEncryptedCredential: Boolean(data.hasEncryptedCredential),
        createdAtIso: toIso(data.createdAt),
        updatedAtIso: toIso(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createServiceIntegration(
  uid: string,
  payload: Omit<ServiceIntegrationRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
): Promise<string> {
  const path = `users/${uid}/integrations`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      provider: payload.provider,
      label: payload.label.trim().slice(0, 120),
      target: payload.target.trim().slice(0, 500),
      status: payload.status,
      monitoringEnabled: Boolean(payload.monitoringEnabled),
      intervalMinutes: payload.intervalMinutes,
      dataOrigin: payload.dataOrigin,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (payload.permissionsGranted?.length) {
      clean.permissionsGranted = payload.permissionsGranted.slice(0, 12);
    }
    if (payload.lastVerifiedAtIso) clean.lastVerifiedAtIso = payload.lastVerifiedAtIso.slice(0, 64);
    if (payload.lastCheckedAtIso) clean.lastCheckedAtIso = payload.lastCheckedAtIso.slice(0, 64);
    if (typeof payload.lastStatusCode === 'number') clean.lastStatusCode = payload.lastStatusCode;
    if (typeof payload.lastLatencyMs === 'number') clean.lastLatencyMs = Math.max(0, Math.min(120000, payload.lastLatencyMs));
    if (typeof payload.lastSslDaysRemaining === 'number') {
      clean.lastSslDaysRemaining = Math.max(-3650, Math.min(3650, payload.lastSslDaysRemaining));
    }
    if (payload.lastError) clean.lastError = payload.lastError.slice(0, 500);
    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateServiceIntegration(
  uid: string,
  id: string,
  updates: Partial<ServiceIntegrationRecord>
): Promise<void> {
  const path = `users/${uid}/integrations/${id}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    const allowed: Array<keyof ServiceIntegrationRecord> = [
      'label',
      'target',
      'status',
      'monitoringEnabled',
      'intervalMinutes',
      'permissionsGranted',
      'lastVerifiedAtIso',
      'lastCheckedAtIso',
      'lastStatusCode',
      'lastLatencyMs',
      'lastSslDaysRemaining',
      'lastError',
      'dataOrigin',
    ];
    for (const key of allowed) {
      if (updates[key] !== undefined) clean[key] = updates[key];
    }
    await updateDoc(doc(db, path), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteServiceIntegration(uid: string, id: string): Promise<void> {
  const path = `users/${uid}/integrations/${id}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function loadMonitoringChecks(uid: string): Promise<MonitoringCheckRecord[]> {
  const path = `users/${uid}/monitoringChecks`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        integrationId: String(data.integrationId || ''),
        provider: data.provider as MonitoringCheckRecord['provider'],
        target: String(data.target || ''),
        label: String(data.label || ''),
        ok: Boolean(data.ok),
        statusCode: typeof data.statusCode === 'number' ? data.statusCode : undefined,
        latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : undefined,
        dataOrigin: (data.dataOrigin || 'unavailable') as MonitoringCheckRecord['dataOrigin'],
        sslValid: typeof data.sslValid === 'boolean' ? data.sslValid : undefined,
        sslDaysRemaining:
          typeof data.sslDaysRemaining === 'number' ? data.sslDaysRemaining : undefined,
        sslIssuer: data.sslIssuer ? String(data.sslIssuer) : undefined,
        sslValidTo: data.sslValidTo ? String(data.sslValidTo) : undefined,
        signalSummary: String(data.signalSummary || ''),
        errorMessage: data.errorMessage ? String(data.errorMessage) : undefined,
        recentFailureCount:
          typeof data.recentFailureCount === 'number' ? data.recentFailureCount : undefined,
        checkedAtIso: String(data.checkedAtIso || toIso(data.createdAt)),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createMonitoringCheck(
  uid: string,
  payload: Omit<MonitoringCheckRecord, 'id' | 'ownerId'>
): Promise<string> {
  const path = `users/${uid}/monitoringChecks`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      integrationId: payload.integrationId.slice(0, 128),
      provider: payload.provider,
      target: payload.target.slice(0, 500),
      label: payload.label.slice(0, 120),
      ok: Boolean(payload.ok),
      dataOrigin: payload.dataOrigin,
      signalSummary: payload.signalSummary.slice(0, 500),
      checkedAtIso: payload.checkedAtIso.slice(0, 64),
      createdAt: serverTimestamp(),
    };
    if (typeof payload.statusCode === 'number') clean.statusCode = payload.statusCode;
    if (typeof payload.latencyMs === 'number') {
      clean.latencyMs = Math.max(0, Math.min(120000, payload.latencyMs));
    }
    if (typeof payload.sslValid === 'boolean') clean.sslValid = payload.sslValid;
    if (typeof payload.sslDaysRemaining === 'number') {
      clean.sslDaysRemaining = Math.max(-3650, Math.min(3650, payload.sslDaysRemaining));
    }
    if (payload.sslIssuer) clean.sslIssuer = payload.sslIssuer.slice(0, 200);
    if (payload.sslValidTo) clean.sslValidTo = payload.sslValidTo.slice(0, 64);
    if (payload.errorMessage) clean.errorMessage = payload.errorMessage.slice(0, 500);
    if (typeof payload.recentFailureCount === 'number') {
      clean.recentFailureCount = Math.max(0, Math.min(1000, payload.recentFailureCount));
    }
    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function loadEarlyWarnings(uid: string): Promise<EarlyWarningRecord[]> {
  const path = `users/${uid}/earlyWarnings`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        integrationId: data.integrationId ? String(data.integrationId) : undefined,
        service: String(data.service || ''),
        category: data.category as EarlyWarningRecord['category'],
        severity: (data.severity || 'medium') as EarlyWarningRecord['severity'],
        status: (data.status || 'active') as EarlyWarningRecord['status'],
        title: String(data.title || ''),
        whatDetected: String(data.whatDetected || ''),
        whyItMightHappen: String(data.whyItMightHappen || ''),
        supportingEvidence: Array.isArray(data.supportingEvidence)
          ? data.supportingEvidence.map(String)
          : [],
        impactIfIgnored: String(data.impactIfIgnored || ''),
        whatToDoNow: Array.isArray(data.whatToDoNow) ? data.whatToDoNow.map(String) : [],
        howToPrevent: Array.isArray(data.howToPrevent) ? data.howToPrevent.map(String) : [],
        dataOrigin: (data.dataOrigin || 'historical') as EarlyWarningRecord['dataOrigin'],
        dedupKey: String(data.dedupKey || d.id),
        occurrenceCount: typeof data.occurrenceCount === 'number' ? data.occurrenceCount : 1,
        lastDetectedAtIso: String(data.lastDetectedAtIso || toIso(data.updatedAt)),
        resolvedAtIso: data.resolvedAtIso ? String(data.resolvedAtIso) : undefined,
        createdAtIso: toIso(data.createdAt),
        updatedAtIso: toIso(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createEarlyWarning(
  uid: string,
  payload: Omit<EarlyWarningRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
): Promise<string> {
  const path = `users/${uid}/earlyWarnings`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      service: payload.service.slice(0, 120),
      category: payload.category,
      severity: payload.severity,
      status: payload.status,
      title: payload.title.slice(0, 200),
      whatDetected: payload.whatDetected.slice(0, 1000),
      whyItMightHappen: payload.whyItMightHappen.slice(0, 1000),
      supportingEvidence: payload.supportingEvidence.slice(0, 12),
      impactIfIgnored: payload.impactIfIgnored.slice(0, 1000),
      whatToDoNow: payload.whatToDoNow.slice(0, 10),
      howToPrevent: payload.howToPrevent.slice(0, 10),
      dataOrigin: payload.dataOrigin,
      dedupKey: payload.dedupKey.slice(0, 180),
      occurrenceCount: Math.max(1, Math.min(100000, payload.occurrenceCount || 1)),
      lastDetectedAtIso: payload.lastDetectedAtIso.slice(0, 64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (payload.integrationId) clean.integrationId = payload.integrationId.slice(0, 128);
    if (payload.resolvedAtIso) clean.resolvedAtIso = payload.resolvedAtIso.slice(0, 64);
    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateEarlyWarning(
  uid: string,
  id: string,
  updates: Partial<
    Pick<
      EarlyWarningRecord,
      | 'status'
      | 'severity'
      | 'whatDetected'
      | 'whyItMightHappen'
      | 'supportingEvidence'
      | 'impactIfIgnored'
      | 'whatToDoNow'
      | 'howToPrevent'
      | 'occurrenceCount'
      | 'lastDetectedAtIso'
      | 'resolvedAtIso'
    >
  >
): Promise<void> {
  const path = `users/${uid}/earlyWarnings/${id}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    for (const [key, val] of Object.entries(updates)) {
      if (val !== undefined) clean[key] = val;
    }
    await updateDoc(doc(db, path), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function loadNotifications(uid: string): Promise<NotificationRecord[]> {
  const path = `users/${uid}/notifications`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        channel: data.channel as NotificationRecord['channel'],
        severity: data.severity as NotificationRecord['severity'],
        title: String(data.title || ''),
        message: String(data.message || ''),
        dedupKey: String(data.dedupKey || ''),
        deliveryStatus: data.deliveryStatus as NotificationRecord['deliveryStatus'],
        deliveryDetail: data.deliveryDetail ? String(data.deliveryDetail) : undefined,
        providerMessageId: data.providerMessageId ? String(data.providerMessageId) : undefined,
        relatedWarningId: data.relatedWarningId ? String(data.relatedWarningId) : undefined,
        relatedIntegrationId: data.relatedIntegrationId
          ? String(data.relatedIntegrationId)
          : undefined,
        createdAtIso: toIso(data.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createNotificationLog(
  uid: string,
  payload: Omit<NotificationRecord, 'id' | 'ownerId' | 'createdAtIso'>
): Promise<string> {
  const path = `users/${uid}/notifications`;
  try {
    const clean: Record<string, unknown> = {
      ownerId: uid,
      channel: payload.channel,
      severity: payload.severity,
      title: payload.title.slice(0, 200),
      message: payload.message.slice(0, 1500),
      dedupKey: payload.dedupKey.slice(0, 180),
      deliveryStatus: payload.deliveryStatus,
      createdAt: serverTimestamp(),
    };
    if (payload.deliveryDetail) clean.deliveryDetail = payload.deliveryDetail.slice(0, 400);
    if (payload.providerMessageId) clean.providerMessageId = payload.providerMessageId.slice(0, 128);
    if (payload.relatedWarningId) clean.relatedWarningId = payload.relatedWarningId.slice(0, 128);
    if (payload.relatedIntegrationId) {
      clean.relatedIntegrationId = payload.relatedIntegrationId.slice(0, 128);
    }
    const ref = await addDoc(collection(db, path), clean);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function clearMonitoringHistoryData(uid: string): Promise<void> {
  const targets = ['monitoringChecks', 'earlyWarnings', 'notifications'] as const;
  for (const colName of targets) {
    const path = `users/${uid}/${colName}`;
    try {
      const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        await deleteDoc(doc(db, path, d.id));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }
}

export interface StoredEncryptedOAuthEnvelope {
  provider: 'github' | 'vercel';
  accountLabel: string;
  providerUserId?: string;
  scopes: string[];
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
  expiresAtIso?: string;
  connectedAtIso: string;
  updatedAtIso: string;
}

export async function saveOAuthVaultEnvelope(
  uid: string,
  envelope: StoredEncryptedOAuthEnvelope
): Promise<void> {
  const path = `users/${uid}/oauthVault/${envelope.provider}`;
  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      provider: envelope.provider,
      accountLabel: envelope.accountLabel.slice(0, 160),
      ...(envelope.providerUserId ? { providerUserId: envelope.providerUserId.slice(0, 128) } : {}),
      scopes: Array.isArray(envelope.scopes) ? envelope.scopes.slice(0, 20) : [],
      ciphertext: envelope.ciphertext,
      iv: envelope.iv,
      authTag: envelope.authTag,
      keyVersion: envelope.keyVersion.slice(0, 40),
      ...(envelope.expiresAtIso ? { expiresAtIso: envelope.expiresAtIso.slice(0, 64) } : {}),
      connectedAtIso: envelope.connectedAtIso.slice(0, 64),
      updatedAtIso: envelope.updatedAtIso.slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadOAuthVaultEnvelopes(
  uid: string
): Promise<Partial<Record<'github' | 'vercel', StoredEncryptedOAuthEnvelope>>> {
  const path = `users/${uid}/oauthVault`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(10));
    const snap = await getDocs(q);
    const out: Partial<Record<'github' | 'vercel', StoredEncryptedOAuthEnvelope>> = {};
    for (const d of snap.docs) {
      const data = d.data();
      const rawProvider = data.provider;
      if ((rawProvider === 'github' || rawProvider === 'vercel') && typeof data.ciphertext === 'string') {
        const provider: 'github' | 'vercel' = rawProvider;
        out[provider] = {
          provider,
          accountLabel: String(data.accountLabel || provider),
          providerUserId: typeof data.providerUserId === 'string' ? data.providerUserId : undefined,
          scopes: Array.isArray(data.scopes) ? data.scopes.map(String) : [],
          ciphertext: data.ciphertext,
          iv: String(data.iv || ''),
          authTag: String(data.authTag || ''),
          keyVersion: String(data.keyVersion || ''),
          expiresAtIso: typeof data.expiresAtIso === 'string' ? data.expiresAtIso : undefined,
          connectedAtIso: String(data.connectedAtIso || ''),
          updatedAtIso: String(data.updatedAtIso || ''),
        };
      }
    }
    return out;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function deleteOAuthVaultEnvelope(
  uid: string,
  provider: 'github' | 'vercel'
): Promise<void> {
  const path = `users/${uid}/oauthVault/${provider}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
