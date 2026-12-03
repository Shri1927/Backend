import { z } from 'zod';
import { PAN_REGEX, E164_INDIA_REGEX, normalizeMobile, normalizePan, normalizeEmail, normalizeName } from '../../utils/normalizers.js';

const deviceSchema = z
  .object({
    installationId: z.string().uuid(),
    platform: z.enum(['android', 'ios', 'ANDROID', 'IOS']),
    appVersion: z.string().trim().min(1).max(30),
    osVersion: z.string().trim().max(30).optional(),
    deviceModel: z.string().trim().max(100).optional(),
  })
  .strict()
  .optional();

const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters long.')
  .max(128, 'Password must not exceed 128 characters.');

export const registerRequestOtpSchema = z
  .object({
    emailAddress: z
      .string()
      .transform(normalizeEmail)
      .refine((v) => z.string().email().safeParse(v).success, 'Valid email address is required.'),
    fullName: z
      .string()
      .transform(normalizeName)
      .refine((v) => v.length >= 2 && v.length <= 200)
      .optional(),
    dateOfBirth: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    panNumber: z
      .string()
      .transform(normalizePan)
      .refine((v) => PAN_REGEX.test(v))
      .optional(),
    mobileNumber: z
      .string()
      .transform(normalizeMobile)
      .refine((v) => E164_INDIA_REGEX.test(v))
      .optional(),
  })
  .strict();

export const verifyOtpSchema = z
  .object({
    challengeId: z.string().uuid(),
    otp: z.string().regex(/^[0-9]{6}$/, 'OTP must be 6 digits.'),
  })
  .strict();

export const resendOtpSchema = z
  .object({
    challengeId: z.string().uuid(),
  })
  .strict();

export const registerCompleteSchema = z
  .object({
    fullName: z
      .string()
      .transform(normalizeName)
      .refine((v) => v.length >= 2 && v.length <= 200, 'Full name must be between 2 and 200 characters.'),
    dateOfBirth: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth must be in YYYY-MM-DD format.')
      .refine((val) => {
        const d = new Date(`${val}T00:00:00.000Z`);
        if (Number.isNaN(d.getTime())) return false;
        return d.toISOString().startsWith(val) && d <= new Date();
      }, 'Date of birth must be a valid past or current date.'),
    panNumber: z
      .string()
      .transform(normalizePan)
      .refine((v) => PAN_REGEX.test(v), 'Invalid PAN format.'),
    mobileNumber: z
      .string()
      .transform(normalizeMobile)
      .refine((v) => E164_INDIA_REGEX.test(v), 'Valid Indian mobile number is required.'),
    emailAddress: z
      .string()
      .transform(normalizeEmail)
      .refine((v) => z.string().email().safeParse(v).success, 'Valid email address is required.'),
    password: passwordSchema,
    confirmPassword: z.string().min(1),
    verificationToken: z.string().min(16),
    legalAcknowledgments: z
      .array(
        z
          .object({
            documentId: z.string().uuid(),
            decision: z.enum(['ACKNOWLEDGED', 'ACCEPTED']),
          })
          .strict(),
      )
      .min(1, 'Legal acknowledgments are required.'),
    device: deviceSchema,
  })
  .strict()
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const loginSchema = z
  .object({
    identifier: z.string().trim().min(5).max(50),
    password: z.string().min(1).max(128),
    device: deviceSchema,
  })
  .strict();

export const refreshSchema = z
  .object({
    refreshToken: z.string().min(16),
  })
  .strict();

export const forgotPasswordSchema = z
  .object({
    identifier: z.string().trim().min(5).max(50),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    resetToken: z.string().min(16),
    password: passwordSchema,
    confirmPassword: z.string().min(1),
  })
  .strict()
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

