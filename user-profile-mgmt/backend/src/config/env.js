import { z } from "zod";
import { publicUrls } from './publicUrls.js';

const boolFromEnv = (defaultVal) =>
  z
    .preprocess((val) => {
      if (val === undefined || val === "") return defaultVal;
      if (typeof val === "boolean") return val;
      return String(val).toLowerCase() === "true";
    }, z.boolean())
    .default(defaultVal);

const envSchema = z.object({
  // Runtime
  NODE_ENV: z
    .enum(["development", "test", "staging", "production"])
    .default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().min(1).optional(),
  ADMIN_MFA_ENABLED: boolFromEnv(true),

  // Database & Cache
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),

  // JWT
  JWT_SIGNING_KEY: z.string().min(1, "JWT_SIGNING_KEY is required"),
  JWT_ISSUER: z.string().min(1, "JWT_ISSUER is required"),
  JWT_ADMIN_AUDIENCE: z.string().min(1, "JWT_ADMIN_AUDIENCE is required"),
  JWT_CLIENT_AUDIENCE: z.string().min(1, "JWT_CLIENT_AUDIENCE is required"),
  JWT_ACCESS_EXPIRY: z.string().default("15m"),
  JWT_REFRESH_EXPIRY_DAYS: z.coerce.number().int().positive().default(30),

  // Encryption & HMAC keys
  FIELD_ENCRYPTION_KEY: z.string().min(1, "FIELD_ENCRYPTION_KEY is required"),
  IDENTIFIER_HMAC_KEY: z.string().min(1, "IDENTIFIER_HMAC_KEY is required"),
  OTP_HMAC_KEY: z.string().optional(),
  OTP_HMAC_SECRET: z.string().optional(),

  // OTP Provider & Policy (SMTP)
  OTP_PROVIDER: z.enum(["smtp", "mock"]).default("smtp"),
  EMAIL_OTP_ENABLED: boolFromEnv(true),
  SMS_OTP_ENABLED: boolFromEnv(false),
  OTP_LENGTH: z.coerce.number().int().positive().default(6),
  OTP_EXPIRY_SECONDS: z.coerce.number().int().positive().optional(),
  OTP_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().positive().optional(),
  OTP_RESEND_SECONDS: z.coerce.number().int().positive().default(60),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_MAX_SENDS_PER_HOUR: z.coerce.number().int().positive().default(5),
  OTP_VERIFICATION_PROOF_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(600),

  // SMTP Configuration
  SMTP_HOST: z.string().default("smtp.gmail.com"),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_SECURE: boolFromEnv(true),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM_EMAIL: z.string().optional(),
  SMTP_FROM_NAME: z.string().default("SIFGuru"),
  SMTP_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  SMTP_SOCKET_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  SMTP_TEST_RECIPIENT: z.string().optional(),

  // Origins & URLs
  PUBLIC_BASE_URL: z.string().optional(),
  ADMIN_ORIGIN: z.string().min(1, "ADMIN_ORIGIN is required"),
  CLIENT_ORIGINS: z.string().default(""),
  PUBLIC_API_URL: z.string().min(1, "PUBLIC_API_URL is required"),
  // Server-to-server operations bridge; never placed in VITE_ variables.
  SIF_API_BASE_URL: z.string().optional(),
  SIF_ALLOW_INTERNAL_HTTP: boolFromEnv(false),
  SIF_MONITOR_API_KEY: z.string().optional(),

  // Logging
  LOG_LEVEL: z.string().default("info"),

  // Automated Gmail Investment Ingestion (disabled by default)
  INGESTION_ENABLED: boolFromEnv(false),
  INGESTION_SCHEDULER_ENABLED: boolFromEnv(false),
  INGESTION_DEFAULT_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(1440).default(5),
  INGESTION_MAX_ATTACHMENT_BYTES: z.coerce.number().int().positive().default(25 * 1024 * 1024),
  INGESTION_MAX_EXTRACTED_BYTES: z.coerce.number().int().positive().default(100 * 1024 * 1024),
  INGESTION_MAX_ARCHIVE_ENTRIES: z.coerce.number().int().positive().default(50),
  INGESTION_MAX_CONCURRENT_JOBS: z.coerce.number().int().min(1).max(5).default(1),
  INGESTION_EXTRACTION_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(300).default(60),
  INGESTION_TEMP_DIRECTORY: z.string().optional(),
  INGESTION_BATCH_SIZE: z.coerce.number().int().min(50).max(5000).default(500),
  INGESTION_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  INGESTION_PYTHON_EXECUTABLE: z.string().default("python"),
});

function validateEnv() {
  const input = { ...process.env };
  if (input.PUBLIC_BASE_URL?.trim()) Object.assign(input, publicUrls(input.PUBLIC_BASE_URL));
  const result = envSchema.safeParse(input);

  if (!result.success) {
    const formatted = result.error.flatten().fieldErrors;
    console.error(
      "❌ Invalid environment variables:",
      JSON.stringify(formatted, null, 2),
    );
    throw new Error("Environment validation failed. Check required variables.");
  }

  const data = result.data;
  const otpHmacSecret = data.OTP_HMAC_SECRET || data.OTP_HMAC_KEY;
  if (!otpHmacSecret) {
    throw new Error(
      "Environment validation failed: OTP_HMAC_SECRET (or OTP_HMAC_KEY) is required.",
    );
  }

  if (data.NODE_ENV === "production" && data.OTP_PROVIDER === "mock") {
    throw new Error("OTP_PROVIDER=mock is strictly prohibited in production.");
  }

  return Object.freeze({
    ...data,
    // Password-only admin sign-in is a temporary local development option.
    ADMIN_MFA_ENABLED:
      data.NODE_ENV !== "development" || data.ADMIN_MFA_ENABLED,
    OTP_HMAC_KEY: otpHmacSecret,
    OTP_HMAC_SECRET: otpHmacSecret,
    OTP_TTL_SECONDS: data.OTP_EXPIRY_SECONDS ?? data.OTP_TTL_SECONDS,
    OTP_RESEND_SECONDS:
      data.OTP_RESEND_COOLDOWN_SECONDS ?? data.OTP_RESEND_SECONDS,
  });
}

export const env = validateEnv();
