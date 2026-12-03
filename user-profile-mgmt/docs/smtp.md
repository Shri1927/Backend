# SIFGuru — SMTP-Based Email OTP Architecture & Operations Guide

> **Note:** Fast2SMS mobile OTP has been replaced with centralized **SMTP-based Email OTP** via Nodemailer.

## 1. Architecture
- **Generator & Verifier:** Node.js backend (`crypto.randomInt`) generates 6-digit codes and stores keyed HMAC-SHA256 hashes in PostgreSQL (`auth.otp_requests`), clearing `otp_hash` upon verification, expiry, or invalidation.
- **Delivery Adapter:** `backend/src/integrations/email/` (`smtp.config.js`, `smtp.service.js`, `email.service.js`, and responsive HTML + plain-text `templates/`).
- **Abuse Controls:** Redis (`otp:cooldown:*`, `otp:rate:*`) enforces 60s resend cooldown and 5 sends/hour/destination, failing closed (503) if Redis is unavailable.
- **Supported OTP Purposes:** `REGISTRATION`, `FORGOT_PASSWORD`, `CHANGE_MOBILE`, `VERIFY_EMAIL`, `CHANGE_EMAIL_CURRENT`, `CHANGE_EMAIL_NEW`.

## 2. Gmail Setup for Development (Google App Password)
1. Enable **2-Step Verification** on your Google Account (`myaccount.google.com/security`).
2. Go to **App passwords**, create a new app password (e.g., `SIFGuru Local`), and copy the 16-character password.
3. Configure `.env`:
   ```env
   OTP_PROVIDER=smtp
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_SECURE=true
   SMTP_USER=your-email@gmail.com
   SMTP_PASSWORD=your-16-char-app-password
   SMTP_FROM_EMAIL=your-email@gmail.com
   SMTP_FROM_NAME=SIFGuru
   SMTP_TEST_RECIPIENT=your-test-inbox@gmail.com
   ```
   > Never use your actual Gmail password or commit `.env` to Git.

## 3. Testing SMTP Delivery
Run the dedicated SMTP test command from `backend/`:
```bash
npm run test:smtp
```
It validates environment variables, verifies the SMTP connection, generates a 6-digit test OTP, sends an email to `SMTP_TEST_RECIPIENT`, and reports acceptance without printing passwords or OTPs.

## 4. Production Migration & Hostinger VPS
- Switch `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM_EMAIL` to your production transactional email provider (e.g., Zoho Mail, Amazon SES, Postmark, Brevo SMTP) with zero code changes.
- Verify outbound TCP connectivity on port **465** or **587** from your Hostinger VPS (do not expose inbound SMTP ports).
- Configure **SPF**, **DKIM**, and **DMARC** DNS records for your sending domain to protect deliverability and inbox placement.
- Monitor SMTP health and OTP acceptance/failure counts in the Super Admin **System Health** page (`GET /api/v1/super-admin/system/email`).
