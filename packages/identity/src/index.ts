/**
 * Identity vocabulary for Customers and Staff: authentication, permissions, Current Session
 * payloads and account administration. Runtime values come from the factory and facades;
 * contracts, schemas and interfaces are published alongside them.
 *
 * Uses explicit named exports only (no wildcard re-exports) and stays connection-free on import.
 */
export { createIdentityServices, login, logout, updateMyProfile, updateProfile } from './helpers';
export type { IdentityServices } from './helpers';

export { AUTH_ERROR_CATALOG, AUTH_SUCCESS_MESSAGES } from './constants';

export {
  ActorTypeSchema,
  AuthProviderSchema,
  GuestPrincipalIdSchema,
  OrganizationIdSchema,
  PERMISSION_CODES,
  PaymentProviderSchema,
  PermissionCodeSchema,
  PermissionIdSchema,
  PortalRoleSchema,
  RoleGrantSchema,
  RoleIdSchema,
  RoleScopeSchema,
  SessionPayloadSchema,
  UserVOSchema,
  adminSession,
  createUserVO,
  customerRole,
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
  staffRole,
  systemAdmin,
} from './features/contracts';
export type {
  ActorType,
  AuthProvider,
  AuthResult,
  GuestPrincipalId,
  OrganizationId,
  PaymentProvider,
  PermissionCode,
  PermissionId,
  PortalRole,
  RoleGrant,
  RoleId,
  RoleScope,
  SessionPayload,
  UserVO,
  UserWithPassword,
} from './features/contracts';

export { AuthCredentialsSchema, AuthService, RegisterInputSchema } from './features/authentication';
export type { AuthCredentials, IAuthService, RegisterInput } from './features/authentication';

export { PermissionService } from './features/permissions';
export type { IPermissionService } from './features/permissions';

export {
  CurrentSessionIdentityResolver,
  buildCurrentSessionPayload,
} from './features/current-session';
export type {
  CurrentAuthorizationContext,
  CurrentSessionIdentity,
  CurrentSessionUser,
  ICurrentSessionIdentityResolver,
} from './features/current-session';

export { AdminUserService } from './features/admin-users';
export type {
  AdminUser,
  CreateAdminInput,
  IAdminUserService,
  PermissionOverrideInput,
  UpdateAdminInput,
} from './features/admin-users';

export { AdminRoleService } from './features/admin-roles';
export type {
  IAdminRoleService,
  PermissionItem,
  RoleWithPermissions,
} from './features/admin-roles';

export { UserService, getUserFullName } from './features/accounts';
export type {
  Address,
  HashStrategy,
  IUserService,
  PasswordCredentials,
  User,
} from './features/accounts';

export { createNotificationInbox } from './features/notification-inbox';
export type {
  CreateNotificationInput,
  INotificationService,
  Notification,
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
  IdentityReadExecutor,
  IdentityTransaction,
  IdentityUpdateExecutor,
  PartnerUserProfile,
  PartnerUserSummary,
} from './features/partner-users';

export { getUserById, getUsersByIds } from './features/user-queries';
export type { UserRow } from './features/user-queries';

export {
  SESSION_REALMS,
  SESSION_TOKEN_BYTES,
  STAFF_SESSION_TTL_MS,
  STAFF_SESSION_TTL_SECONDS,
  createSession,
  generateSessionToken,
  hashSessionToken,
  resolveSession,
  revokeAllPrincipalSessions,
  revokeSession,
} from './features/sessions';
export type {
  CreateSessionInput,
  CreatedSession,
  ResolveSessionOptions,
  SessionRealm,
} from './features/sessions';
