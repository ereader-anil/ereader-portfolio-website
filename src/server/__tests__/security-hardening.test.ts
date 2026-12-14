import { describe, expect, it } from 'vitest';
import {
  buildTotpOtpAuthUri,
  decryptSensitiveField,
  encryptSensitiveField,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  isCpoStaff,
  resolveTenantScope,
  signLocalToken,
  signRefreshToken,
  validatePasswordStrength,
  verifyLocalToken,
  verifyPassword,
  verifyRefreshToken,
  verifyTotpCode,
  type AuthUser,
} from '../auth.ts';
import {
  computeEsewaHmacSignature,
  createRateLimiter,
  isPrivateOrReservedIpv4,
  isSafePublicUrl,
  isValidUuid,
  sanitizeLogObject,
  verifyEsewaHmacSignature,
} from '../middleware/security.ts';
import { sanitizeOcppPayloadForLogging, validateIncomingOcppCall } from '../ocpp/validator.ts';

describe('PRIME CHARGE CSMS — Mandatory Security Hardening Verification Suite', () => {
  describe('1. Authentication, Password Hashing, Encryption & TOTP MFA', () => {
    it('hashes passwords with unique per-user scrypt salts and verifies in constant time', () => {
      const h1 = hashPassword('PrimeSecure2026!');
      const h2 = hashPassword('PrimeSecure2026!');
      expect(h1).not.toBe(h2);
      expect(h1.startsWith('scrypt:')).toBe(true);
      expect(verifyPassword('PrimeSecure2026!', h1)).toBe(true);
      expect(verifyPassword('WrongPassword2026!', h1)).toBe(false);
      expect(verifyPassword('', null)).toBe(false);
    });

    it('enforces baseline password strength rules', () => {
      expect(validatePasswordStrength('short1').valid).toBe(false);
      expect(validatePasswordStrength('onlyletters').valid).toBe(false);
      expect(validatePasswordStrength('12345678').valid).toBe(false);
      expect(validatePasswordStrength('PrimeAdmin2026!').valid).toBe(true);
    });

    it('encrypts sensitive fields with AES-256-GCM and rejects tampered ciphertexts', () => {
      const secret = generateTotpSecret();
      const enc1 = encryptSensitiveField(secret);
      const enc2 = encryptSensitiveField(secret);
      expect(enc1).not.toBe(enc2); // unique random 96-bit IV per encryption
      expect(enc1.startsWith('enc:v1:')).toBe(true);
      expect(decryptSensitiveField(enc1)).toBe(secret);

      // Tamper with ciphertext / auth tag -> must fail closed (return null)
      const tampered = `${enc1.slice(0, -2)}ff`;
      expect(decryptSensitiveField(tampered)).toBeNull();
      expect(decryptSensitiveField('plaintext-unencrypted')).toBeNull();
    });

    it('generates and validates RFC-6238 TOTP MFA codes across valid time windows', () => {
      const secret = generateTotpSecret();
      const fixedNow = 1770000000000;
      const validCode = generateTotpCode(secret, fixedNow);
      const prevStepCode = generateTotpCode(secret, fixedNow - 30_000);
      const expiredCode = generateTotpCode(secret, fixedNow - 120_000);

      expect(validCode).toMatch(/^\d{6}$/);
      expect(verifyTotpCode(secret, validCode, 1, fixedNow)).toBe(true);
      expect(verifyTotpCode(secret, prevStepCode, 1, fixedNow)).toBe(true);
      expect(verifyTotpCode(secret, expiredCode, 1, fixedNow)).toBe(false);
      expect(verifyTotpCode(secret, '000000', 0, fixedNow)).toBe(validCode === '000000');

      const uri = buildTotpOtpAuthUri('admin@primerenewables.com.np', secret);
      expect(uri).toContain('otpauth://totp/');
      expect(uri).toContain(`secret=${secret}`);
    });

    it('stamps access & refresh tokens with unique jti and tokenVersion and enforces strict type separation', () => {
      const access1 = signLocalToken({
        userId: '11111111-1111-4111-8111-111111111111',
        email: 'cpo@prime.np',
        role: 'CPO_ADMIN',
        tokenVersion: 3,
      });
      const access2 = signLocalToken({
        userId: '11111111-1111-4111-8111-111111111111',
        email: 'cpo@prime.np',
        role: 'CPO_ADMIN',
        tokenVersion: 3,
      });
      const v1 = verifyLocalToken(access1);
      const v2 = verifyLocalToken(access2);
      expect(v1?.tv).toBe(3);
      expect(v1?.jti).toBeTruthy();
      expect(v1?.jti).not.toBe(v2?.jti);

      const refresh = signRefreshToken({
        userId: '11111111-1111-4111-8111-111111111111',
        email: 'cpo@prime.np',
        tokenVersion: 3,
      });
      const vr = verifyRefreshToken(refresh);
      expect(vr?.tv).toBe(3);
      expect(vr?.jti).toBeTruthy();

      // Cross-type token confusion must fail
      expect(verifyLocalToken(refresh)).toBeNull();
      expect(verifyRefreshToken(access1)).toBeNull();
    });
  });

  describe('2. RBAC & Multi-Tenant CPO Isolation', () => {
    const cpoAdminA: AuthUser = {
      id: 'aaaa1111-1111-4111-8111-111111111111',
      uid: 'uid-a',
      email: 'admin@cpo-a.np',
      name: 'CPO A Admin',
      role: 'CPO_ADMIN',
      organizationId: '11111111-1111-4111-8111-111111111111',
      assignedStationIds: [],
      customPermissions: [],
      permissions: [],
      approvalStatus: 'APPROVED',
      status: 'ACTIVE',
      mustChangePassword: false,
    };

    const customerUser: AuthUser = {
      id: 'bbbb2222-2222-4222-8222-222222222222',
      uid: 'uid-cust',
      email: 'driver@example.np',
      name: 'EV Driver',
      role: 'CUSTOMER',
      organizationId: '11111111-1111-4111-8111-111111111111',
      assignedStationIds: [],
      customPermissions: [],
      permissions: [],
      approvalStatus: 'APPROVED',
      status: 'ACTIVE',
      mustChangePassword: false,
    };

    it('strictly blocks cross-tenant CPO access', () => {
      const sameOrg = resolveTenantScope(cpoAdminA, '11111111-1111-4111-8111-111111111111');
      expect(sameOrg.allowed).toBe(true);
      expect(sameOrg.orgId).toBe('11111111-1111-4111-8111-111111111111');

      const otherOrg = resolveTenantScope(cpoAdminA, '22222222-2222-4222-8222-222222222222');
      expect(otherOrg.allowed).toBe(false);
    });

    it('isolates CUSTOMER role from CPO staff privileges', () => {
      expect(isCpoStaff(customerUser.role)).toBe(false);
      expect(isCpoStaff(cpoAdminA.role)).toBe(true);
      expect(isCpoStaff('UNKNOWN_ROLE')).toBe(false);
    });
  });

  describe('3. SSRF, Input Validation, SQLi Guard & Log Redaction', () => {
    it('blocks private, loopback, cloud metadata, and obfuscated URLs (SSRF prevention)', () => {
      const dangerousUrls = [
        'http://127.0.0.1:8080/admin',
        'http://localhost:5432/',
        'http://169.254.169.254/latest/meta-data/',
        'http://metadata.google.internal/computeMetadata/v1/',
        'https://10.0.0.5/internal-fw.bin',
        'https://172.16.0.10/fw.bin',
        'https://192.168.1.1/cam',
        'http://[::1]:3000/api/health',
        'http://[::ffff:127.0.0.1]/secret',
        'http://2130706433/loopback',
        'https://user:pass@firmware.primerenewables.com.np/fw.bin',
        'javascript:alert(1)',
        'file:///etc/passwd',
      ];
      for (const u of dangerousUrls) {
        expect(isSafePublicUrl(u, { allowRtsp: true }).valid, `Expected SSRF block for ${u}`).toBe(false);
      }

      // Firmware updates must require HTTPS
      expect(
        isSafePublicUrl('http://firmware.primerenewables.com.np/v5.bin', { requireHttps: true }).valid
      ).toBe(false);
      expect(
        isSafePublicUrl('https://firmware.primerenewables.com.np/v5.bin', { requireHttps: true }).valid
      ).toBe(true);
      expect(
        isSafePublicUrl('rtsp://cam.primerenewables.com.np:554/stream1', { allowRtsp: true }).valid
      ).toBe(true);
      expect(isPrivateOrReservedIpv4('169.254.169.254')).toBe(true);
      expect(isPrivateOrReservedIpv4('8.8.8.8')).toBe(false);
    });

    it('rejects SQL injection payloads in UUID path parameter validation', () => {
      expect(isValidUuid("' OR 1=1 --")).toBe(false);
      expect(isValidUuid('1; DROP TABLE users;--')).toBe(false);
      expect(isValidUuid('../../etc/passwd')).toBe(false);
      expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    });

    it('redacts sensitive secrets, passwords, tokens, and OCPP BasicAuth credentials from logs', () => {
      const redacted = sanitizeLogObject({
        email: 'admin@prime.np',
        password: 'SuperSecretPassword123',
        nested: {
          refreshToken: 'pc_ref.abc.def',
          mfaSecretEnc: 'enc:v1:abc',
          safeField: 'PR-CH-01',
        },
      });
      expect(redacted.email).toBe('admin@prime.np');
      expect(redacted.password).toBe('[REDACTED]');
      expect(redacted.nested.refreshToken).toBe('[REDACTED]');
      expect(redacted.nested.mfaSecretEnc).toBe('[REDACTED]');
      expect(redacted.nested.safeField).toBe('PR-CH-01');

      const ocppRedacted = sanitizeOcppPayloadForLogging({
        setVariableData: [
          {
            component: { name: 'SecurityCtrlr' },
            variable: { name: 'BasicAuthPassword' },
            attributeValue: 'VerySecretChargerKey1234',
          },
        ],
      });
      expect(JSON.stringify(ocppRedacted)).not.toContain('VerySecretChargerKey1234');
      expect(JSON.stringify(ocppRedacted)).toContain('[REDACTED-SECRET]');
    });
  });

  describe('4. Payment Gateway Verification & Rate Limiting', () => {
    it('verifies eSewa v2 HMAC-SHA256 signatures and rejects amount tampering', () => {
      const secretKey = 'test_esewa_hmac_secret_2026';
      const fields = {
        total_amount: '845.50',
        transaction_uuid: 'TXN-ESW-998877',
        product_code: 'EPAYTEST',
      };
      const signedFieldNames = 'total_amount,transaction_uuid,product_code';
      const validSig = computeEsewaHmacSignature(fields, signedFieldNames, secretKey);

      expect(
        verifyEsewaHmacSignature({
          fields,
          signedFieldNames,
          signature: validSig,
          secretKey,
        })
      ).toBe(true);

      // Attacker attempts to tamper total_amount from 845.50 -> 1.00
      expect(
        verifyEsewaHmacSignature({
          fields: { ...fields, total_amount: '1.00' },
          signedFieldNames,
          signature: validSig,
          secretKey,
        })
      ).toBe(false);

      // Wrong secret key
      expect(
        verifyEsewaHmacSignature({
          fields,
          signedFieldNames,
          signature: validSig,
          secretKey: 'wrong_key',
        })
      ).toBe(false);
    });

    it('enforces bounded rate limiting to stop brute-force bursts', () => {
      const limiter = createRateLimiter({
        windowMs: 60_000,
        maxRequests: 3,
        message: 'Too many attempts',
      });
      expect(limiter.check('10.1.2.3').allowed).toBe(true);
      expect(limiter.check('10.1.2.3').allowed).toBe(true);
      expect(limiter.check('10.1.2.3').allowed).toBe(true);
      expect(limiter.check('10.1.2.3').allowed).toBe(false);
      expect(limiter.check('10.1.2.4').allowed).toBe(true);
    });
  });

  describe('5. OCPP Payload Security Validation', () => {
    it('rejects malformed or unknown OCPP frames with compliant error codes', () => {
      const badBoot = validateIncomingOcppCall('2.0.1', 'BootNotification', {
        reason: 'InvalidReason',
      });
      expect(badBoot.valid).toBe(false);

      const unknownAction = validateIncomingOcppCall('1.6J', 'MaliciousExecCommand', {});
      expect(unknownAction.valid).toBe(false);
      expect(unknownAction.errorCode).toBe('NotImplemented');
    });
  });
});
