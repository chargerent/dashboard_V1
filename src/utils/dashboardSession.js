export const DASHBOARD_SESSION_TIMEOUT_MS = 15 * 60 * 1000;
const SESSION_KEY_PREFIX = 'dashboardActivity:';

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getDashboardSession(userId, storage = browserStorage()) {
  if (!userId || !storage) return null;
  try {
    const session = JSON.parse(storage.getItem(SESSION_KEY_PREFIX + userId));
    if (session?.userId !== userId || !Number.isFinite(session.authTime) ||
      !Number.isFinite(session.lastActivityAt) || session.authTime <= 0 || session.lastActivityAt <= 0) return null;
    return session;
  } catch {
    return null;
  }
}

function saveSession(session, storage) {
  try {
    storage.setItem(SESSION_KEY_PREFIX + session.userId, JSON.stringify(session));
    return session;
  } catch {
    return null;
  }
}

export function resumeDashboardSession(userId, authTime, now = Date.now(), storage = browserStorage()) {
  if (!userId || !Number.isFinite(authTime) || authTime <= 0 || !storage) return null;
  const saved = getDashboardSession(userId, storage);
  const session = saved && saved.authTime >= authTime ? saved : {
    userId, authTime, lastActivityAt: Math.min(authTime, now),
  };
  if (session.lastActivityAt > now || now - session.lastActivityAt >= DASHBOARD_SESSION_TIMEOUT_MS) return null;
  return session === saved ? session : saveSession(session, storage);
}

export function updateDashboardActivity(userId, now = Date.now(), storage = browserStorage()) {
  const session = getDashboardSession(userId, storage);
  if (!session || session.lastActivityAt > now ||
    now - session.lastActivityAt >= DASHBOARD_SESSION_TIMEOUT_MS) return null;
  return saveSession({...session, lastActivityAt: now}, storage);
}
