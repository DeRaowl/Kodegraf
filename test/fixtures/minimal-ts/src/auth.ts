/**
 * Authentication module — guards routes and provides user context.
 */

export enum UserRole {
  ADMIN = 'admin',
  MEMBER = 'member',
  VIEWER = 'viewer',
}

export interface User {
  id: string;
  email: string;
  role: UserRole;
  displayName: string;
  createdAt: Date;
}

export interface AuthContext {
  user: User;
  token: string;
  expiresAt: Date;
}

/**
 * Middleware that requires a valid auth token.
 * Returns the authenticated user or throws an AuthError.
 */
export async function requireAuth(
  token: string,
  requiredRole?: UserRole,
): Promise<AuthContext> {
  if (!token || token.length < 10) {
    throw new Error('Invalid authentication token');
  }

  // Simulate token verification
  const user: User = {
    id: 'usr_001',
    email: 'alice@example.com',
    role: UserRole.MEMBER,
    displayName: 'Alice',
    createdAt: new Date('2024-01-01'),
  };

  if (requiredRole && user.role !== requiredRole && user.role !== UserRole.ADMIN) {
    throw new Error(`Insufficient permissions: requires ${requiredRole}`);
  }

  return {
    user,
    token,
    expiresAt: new Date(Date.now() + 3600_000),
  };
}

/**
 * Check if a user has a specific role.
 */
export function hasRole(user: User, role: UserRole): boolean {
  return user.role === role || user.role === UserRole.ADMIN;
}
