import { decrypt, maskPan, maskMobile, maskEmail } from '../../security/encryption.js';
import { hasPermission } from './rbac.service.js';

/**
 * Format a client user summary for admin directory listings.
 * Always masks PAN, mobile, and email.
 */
export function formatAdminUserSummary(user) {
  const mobile = decrypt(user.mobileEncrypted);
  const email = decrypt(user.emailEncrypted);
  const panLastFour = user.profile?.panLastFour;

  const platforms = Array.isArray(user.devices)
    ? [...new Set(user.devices.map((d) => d.platform))]
    : [];

  return {
    userId: user.id,
    userCode: user.userCode,
    fullName: user.profile?.fullName || '',
    panNumberMasked: panLastFour ? `XXXXXX${panLastFour}` : 'XXXXXXXXXX',
    mobileMasked: maskMobile(mobile),
    emailMasked: maskEmail(email),
    registeredAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    platforms,
  };
}

/**
 * Format client detail view according to admin's live field-level permissions.
 * - Full PAN is NEVER exposed by default.
 * - DOB requires `users.dob.view`.
 * - Unmasked mobile/email requires `users.contact.view`.
 */
export function formatAdminUserDetail(user, effectivePermissions) {
  const canViewContact = hasPermission(effectivePermissions, 'users.contact.view');
  const canViewDob = hasPermission(effectivePermissions, 'users.dob.view');

  const mobile = decrypt(user.mobileEncrypted);
  const email = decrypt(user.emailEncrypted);
  const pan = user.profile?.panEncrypted ? decrypt(user.profile.panEncrypted) : null;
  const dob =
    canViewDob && user.profile?.dobEncrypted
      ? decrypt(user.profile.dobEncrypted)
      : null;

  return {
    userId: user.id,
    userCode: user.userCode,
    fullName: user.profile?.fullName || '',
    dateOfBirth: dob,
    panNumberMasked: pan ? maskPan(pan) : null,
    mobileNumber: canViewContact ? mobile : maskMobile(mobile),
    emailAddress: canViewContact ? email : maskEmail(email),
    mobileVerifiedAt: user.mobileVerifiedAt,
    emailVerifiedAt: user.emailVerifiedAt,
    registeredAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}
