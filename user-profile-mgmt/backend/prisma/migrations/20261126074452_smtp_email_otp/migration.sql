-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "auth"."OtpPurpose" ADD VALUE 'CHANGE_EMAIL_CURRENT';
ALTER TYPE "auth"."OtpPurpose" ADD VALUE 'CHANGE_EMAIL_NEW';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "auth"."VerificationPurpose" ADD VALUE 'CHANGE_EMAIL_CURRENT';
ALTER TYPE "auth"."VerificationPurpose" ADD VALUE 'CHANGE_EMAIL_NEW';

-- AlterTable
ALTER TABLE "auth"."otp_requests" ADD COLUMN     "failure_reason" VARCHAR(200),
ADD COLUMN     "sent_at" TIMESTAMPTZ,
ALTER COLUMN "channel" SET DEFAULT 'EMAIL',
ALTER COLUMN "otp_hash" DROP NOT NULL,
ALTER COLUMN "provider" SET DEFAULT 'SMTP';
