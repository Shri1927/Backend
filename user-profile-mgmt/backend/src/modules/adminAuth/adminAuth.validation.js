import { z } from "zod";
import { normalizeEmail } from "../../utils/normalizers.js";

const passwordSchema = z
  .string()
  .min(12, "Password must be at least 12 characters long.")
  .max(128, "Password must not exceed 128 characters.");

export const adminLoginSchema = z
  .object({
    emailAddress: z
      .string()
      .transform(normalizeEmail)
      .refine(
        (v) => z.string().email().safeParse(v).success,
        "Valid email address is required.",
      ),
    password: z.string().min(1).max(128),
  })
  .strict();

export const mfaSetupSchema = z
  .object({
    challengeId: z.string().uuid(),
  })
  .strict();

export const mfaVerifySchema = z
  .object({
    challengeId: z.string().uuid(),
    totpCode: z.string().regex(/^[0-9]{6}$/, "TOTP code must be 6 digits."),
  })
  .strict();

export const mfaRecoverySchema = z
  .object({
    challengeId: z.string().uuid(),
    recoveryCode: z.string().trim().min(6).max(20),
  })
  .strict();

export const acceptInvitationSchema = z
  .object({
    invitationToken: z.string().min(16),
    password: passwordSchema,
    confirmPassword: z.string().min(1),
  })
  .strict()
  .refine((d) => d.password === d.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export const adminForgotPasswordSchema = z
  .object({
    emailAddress: z
      .string()
      .transform(normalizeEmail)
      .refine(
        (v) => z.string().email().safeParse(v).success,
        "Valid email address is required.",
      ),
  })
  .strict();

export const adminResetPasswordSchema = z
  .object({
    resetToken: z.string().min(16),
    password: passwordSchema,
    confirmPassword: z.string().min(1),
  })
  .strict()
  .refine((d) => d.password === d.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export const adminChangePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1),
  })
  .strict()
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export const reauthenticateSchema = z
  .object({
    password: z.string().min(1).max(128),
    totpCode: z
      .string()
      .regex(/^[0-9]{6}$/, "TOTP code must be 6 digits.")
      .optional(),
  })
  .strict();
