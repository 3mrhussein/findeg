/**
 * Identity vocabulary for Customers and Staff: authentication, permissions, Current Session
 * payloads and account administration. Runtime values come from the factory and facades;
 * contracts, schemas and interfaces are published alongside them.
 */
export { createIdentityServices, login, logout, updateMyProfile, updateProfile } from './helpers';
export type { IdentityServices } from './helpers';
export * from './constants';
export * from './features/contracts';
export * from './features/authentication';
export * from './features/permissions';
export * from './features/current-session';
export * from './features/admin-users';
export * from './features/admin-roles';
export * from './features/accounts';

export { createNotificationInbox } from './features/notification-inbox';
export type {
  INotificationService,
  Notification,
  CreateNotificationInput,
} from './features/notification-inbox/types';
export {
  findPartnerUserIdsByEmail,
  getPartnerUserById,
  getPartnerUsersByIds,
  verifyUserEmailIfUnset,
} from './features/partner-users';
export type {
  IdentityDatabase,
  IdentityExecutor,
  IdentityTransaction,
  PartnerUserProfile,
  PartnerUserSummary,
} from './features/partner-users';
