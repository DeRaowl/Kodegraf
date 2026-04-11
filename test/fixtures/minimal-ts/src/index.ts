/**
 * Main entry point — re-exports public API.
 */

export { requireAuth, hasRole, UserRole } from './auth.js';
export type { User, AuthContext } from './auth.js';

export { Session } from './models.js';
export type { CreateSessionInput, SessionData } from './models.js';

import { requireAuth } from './auth.js';
import { Session } from './models.js';

/**
 * Convenience function: authenticate and create a session in one step.
 */
export async function authenticateAndCreateSession(
  token: string,
  deviceInfo: string,
  ipAddress: string,
): Promise<Session> {
  const auth = await requireAuth(token);
  return new Session({
    userId: auth.user.id,
    deviceInfo,
    ipAddress,
  });
}
