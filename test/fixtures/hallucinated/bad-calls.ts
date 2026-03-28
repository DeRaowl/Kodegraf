/**
 * Test fixture: file calling wrong functions with wrong args.
 * Used to verify fn-signature and fn-exists checks catch hallucinations.
 */

import { requireAuth, hasRole } from './auth';

// Valid call with correct args
const auth = requireAuth('my-token-12345', undefined);

// Call with too many args
const auth2 = requireAuth('token1', undefined, 'extra-arg');

// Call to function that doesn't exist in the codebase
const result = authenticateUser('token');
const check = validatePermissions('admin');
