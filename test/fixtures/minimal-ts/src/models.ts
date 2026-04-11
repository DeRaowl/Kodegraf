/**
 * Data models for session management.
 */

import type { User } from './auth.js';

export type CreateSessionInput = {
  userId: string;
  deviceInfo: string;
  ipAddress: string;
};

export interface SessionData {
  id: string;
  userId: string;
  deviceInfo: string;
  ipAddress: string;
  createdAt: Date;
  expiresAt: Date;
  isActive: boolean;
}

/**
 * Base class for entities with an ID and timestamps.
 */
export class BaseEntity {
  public readonly id: string;
  public readonly createdAt: Date;

  constructor(id: string) {
    this.id = id;
    this.createdAt = new Date();
  }
}

/**
 * Represents an active user session.
 */
export class Session extends BaseEntity {
  public userId: string;
  public deviceInfo: string;
  public ipAddress: string;
  public expiresAt: Date;
  public isActive: boolean;

  constructor(input: CreateSessionInput) {
    super(`sess_${Date.now()}`);
    this.userId = input.userId;
    this.deviceInfo = input.deviceInfo;
    this.ipAddress = input.ipAddress;
    this.expiresAt = new Date(Date.now() + 86400_000); // 24 hours
    this.isActive = true;
  }

  /**
   * Invalidate this session immediately.
   */
  revoke(): void {
    this.isActive = false;
    this.expiresAt = new Date();
  }

  /**
   * Check whether this session has expired.
   */
  isExpired(): boolean {
    return this.expiresAt < new Date() || !this.isActive;
  }

  /**
   * Convert to a plain data object.
   */
  toData(): SessionData {
    return {
      id: this.id,
      userId: this.userId,
      deviceInfo: this.deviceInfo,
      ipAddress: this.ipAddress,
      createdAt: this.createdAt,
      expiresAt: this.expiresAt,
      isActive: this.isActive,
    };
  }
}
