/**
 * Test fixture: file with bad imports and non-existent function calls.
 * Used to verify that the check system catches AI hallucinations.
 */

import { nonExistent } from './does-not-exist';
import { fakeFunction } from './auth';  // auth exists but fakeFunction doesn't
import { UserRole, requireAuth } from './auth';  // these are valid

const result = unknownGlobalFunction();
const role = UserRole.ADMIN;
const auth = requireAuth('token123');
