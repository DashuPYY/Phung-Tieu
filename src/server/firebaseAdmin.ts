import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { DecodedIdToken, getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

let initialized = false;

function getAdminAuth() {
  const projectId = firebaseConfig.projectId;
  if (!projectId || projectId === 'remixed-project-id') {
    return null;
  }
  if (!initialized) {
    if (getApps().length === 0) {
      initializeApp({ projectId });
    }
    initialized = true;
  }
  return getAuth(getApp());
}

export async function verifyFirebaseBearerToken(
  token: string,
): Promise<DecodedIdToken | null> {
  try {
    const auth = getAdminAuth();
    if (!auth) return null;
    // verifyIdToken(token) without checkRevoked requires no IAM role and works on Starter Tier.
    return await auth.verifyIdToken(token);
  } catch {
    return null;
  }
}
