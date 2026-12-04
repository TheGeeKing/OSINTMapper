/**
 * Clés de déchiffrement des enquêtes chiffrées, gardées en MÉMOIRE.
 *
 * caseId → { userId → { password, expiresAt } }
 *
 * Elles n'expiraient jamais - le mot de passe d'une enquête chiffrée restait en
 * RAM jusqu'au redémarrage, ce qui vide de son sens le chiffrement au repos.
 * Le module est partagé : les routes HTTP (déverrouillage) et la persistance
 * Yjs (écriture du fichier chiffré) lisent les mêmes clés.
 */
const sessionKeys = new Map();
const SESSION_KEY_TTL_MS = 2 * 60 * 60 * 1000; // 2 h d'inactivité

export function getSessionKey(caseId, userId) {
  const entry = sessionKeys.get(caseId)?.get(userId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    sessionKeys.get(caseId).delete(userId);
    return null;
  }
  // Prolonge tant que l'utilisateur travaille sur l'enquête
  entry.expiresAt = Date.now() + SESSION_KEY_TTL_MS;
  return entry.password;
}

export function setSessionKey(caseId, userId, password) {
  if (!sessionKeys.has(caseId)) sessionKeys.set(caseId, new Map());
  sessionKeys.get(caseId).set(userId, { password, expiresAt: Date.now() + SESSION_KEY_TTL_MS });
}

export function clearSessionKeys(caseId) {
  sessionKeys.delete(caseId);
}

// Balayage périodique : sans cela une clé jamais relue resterait en mémoire.
setInterval(() => {
  const now = Date.now();
  for (const [caseId, users] of sessionKeys) {
    for (const [userId, entry] of users) if (now > entry.expiresAt) users.delete(userId);
    if (users.size === 0) sessionKeys.delete(caseId);
  }
}, 15 * 60 * 1000).unref();
