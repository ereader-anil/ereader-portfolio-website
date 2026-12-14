# Administrator-Approved User Registration & Password Recovery Guide

**Platform:** PRIME CHARGE CSMS – Prime Renewables Pvt. Ltd.  
**Default Super Administrator Approval Recipient:** `anil.prenew@gmail.com` (configurable via `ADMIN_APPROVAL_EMAIL`)

---

## 1. Overview

To ensure zero unauthorized accounts can self-register or reset privileged staff credentials without oversight, PRIME CHARGE CSMS enforces **Super Administrator approval** on both:
1. New user account registration (`registration_requests`)
2. Forgot Password / password recovery (`password_recovery_requests` + `password_reset_tokens`)

Plaintext passwords are **never** stored in the database and **never** emailed to users or administrators.

---

## 2. Administrator-Approved User Registration Workflow

```
Applicant submits Register form
  └── POST /api/auth/register-request
        ├── Validates strong password & rejects duplicates (409)
        ├── Hashes password (scrypt) & creates registration_requests row (PENDING_APPROVAL)
        ├── Emails Super Admin (anil.prenew@gmail.com) with 24-hour single-use review link
        └── Applicant has ZERO access (login returns 403 ACCOUNT_PENDING_APPROVAL)
              │
              ▼
Super Administrator reviews request (via email link or Users & Approvals tab)
  ├── REJECT -> Status set to REJECTED, audit logged, zero user account created
  └── APPROVE -> POST /api/auth/registration-requests/:id/approve
        ├── Super Admin confirms/adjusts Role & Assigned Stations
        ├── Creates user record with status = PENDING_ACTIVATION, approvalStatus = APPROVED
        ├── Generates cryptographically random 24-hour single-use activation token (SHA-256 stored)
        ├── Emails activation link to applicant (or provides copyable manual link if SMTP is unconfigured)
        └── Pre-activation login still blocked (403 ACCOUNT_PENDING_ACTIVATION)
              │
              ▼
Applicant clicks activation link (/?action=activate-account&token=...)
  └── POST /api/auth/activate-account
        ├── Verifies token hash, single-use flag, and 24-hour expiry
        ├── Sets user status = ACTIVE and marks activation token used
        ├── Replaying the token fails (400)
        └── User can now sign in with their email & password
```

### First-Run Super Administrator Bootstrap
If the database contains **zero** `PLATFORM_SUPER_ADMIN` accounts, the sign-in screen automatically enables the one-time Super Admin initialization endpoint (`POST /api/auth/bootstrap-super-admin`). Once at least one Super Administrator exists, bootstrap is permanently locked (`403`).

---

## 3. Administrator-Approved Password Recovery Workflow

```
User clicks "Forgot Password" and submits email
  └── POST /api/auth/password-reset/request
        ├── Returns a uniform non-enumerating response (prevents email discovery)
        ├── For active approved accounts: creates password_recovery_requests row (PENDING_APPROVAL)
        └── Emails Super Admin (anil.prenew@gmail.com) with 24-hour review link
              │
              ▼
Super Administrator reviews recovery request (Users & Approvals -> Password Recovery Queue)
  ├── REJECT -> Status set to REJECTED, no reset token is ever generated
  └── APPROVE -> POST /api/auth/password-recovery-requests/:id/approve
        ├── Generates cryptographically random 15-minute single-use reset token (SHA-256 stored)
        ├── Emails secure reset link to the user (or provides copyable manual link if SMTP is unconfigured)
        └── Audit logged under PASSWORD_RECOVERY_APPROVED
              │
              ▼
User opens reset link (/?action=reset-password&token=...) & sets new password
  └── POST /api/auth/password-reset/confirm
        ├── Validates password strength & single-use unexpired token
        ├── Hashes new password (scrypt) & increments users.tokenVersion (+1)
        ├── Immediately invalidates ALL prior JWT access & refresh tokens (401)
        ├── Marks reset token used (replay blocked with 400)
        └── Sends password-changed confirmation email & writes audit log
```

---

## 4. Production SMTP Email Configuration

Email delivery is implemented with `nodemailer` in `src/server/email.ts`.  
Configure the following environment variables in `.env` (see `.env.example`):

```env
APP_URL="https://csms.primerenewables.com"
ADMIN_APPROVAL_EMAIL="anil.prenew@gmail.com"
SMTP_HOST="smtp.gmail.com"
SMTP_PORT="587"
SMTP_SECURE="false"
SMTP_USER="noreply@primerenewables.com"
SMTP_PASS="<your-smtp-app-password>"
SMTP_FROM="PRIME CHARGE CSMS <noreply@primerenewables.com>"
```

### Behavior When SMTP Is Not Yet Configured
PRIME CHARGE CSMS never fabricates email delivery:
- When `SMTP_HOST`, `SMTP_USER`, or `SMTP_PASS` is missing, `email.ts` returns `{ delivered: false, channel: 'NOT_CONFIGURED' }`.
- In the **Users & Approvals** Super Administrator queue, approving a registration or password recovery request displays a clearly labeled **Manual Single-Use Link** box (`manualActivationUrl` / `manualResetUrl`) so the Super Administrator can securely copy and share the single-use link until production SMTP credentials are configured.
- Once SMTP credentials are set, emails are sent automatically over TLS and manual link fallbacks are omitted from API responses.
