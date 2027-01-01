import type { SessionRealm } from '@findeg/db/schema/identity';

export type { SessionRealm };

export interface CreateSessionInput {
  principalId: number;
  realm?: 'staff';
  now?: Date;
}

export interface CreatedSession {
  token: string;
  sessionId: number;
  principalId: number;
  realm: 'staff';
  expiresAt: Date;
}

export interface ResolveSessionOptions {
  realm?: SessionRealm;
  now?: Date;
}
