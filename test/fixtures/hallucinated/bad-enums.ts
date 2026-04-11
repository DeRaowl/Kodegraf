/**
 * Test fixture: file using wrong enum values.
 * Used to verify that the enum-value check catches hallucinated enum members.
 */

import { UserRole } from './auth';

// Valid enum access
const admin = UserRole.ADMIN;
const member = UserRole.MEMBER;

// Invalid enum access — these don't exist on UserRole
const user = UserRole.USER;
const superAdmin = UserRole.SUPER_ADMIN;
const guest = UserRole.GUEST;
