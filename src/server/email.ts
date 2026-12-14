/**
 * @fileoverview Server-side transactional email delivery service for PRIME CHARGE CSMS.
 *
 * Uses Nodemailer SMTP when `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASS` are configured.
 * Never claims email delivery succeeded when SMTP is not configured; instead returns
 * `{ delivered: false, channel: 'NOT_CONFIGURED', error: ... }` so operators and audit logs
 * always have an honest delivery status.
 *
 * Never sends plaintext passwords via email.
 */

import nodemailer from 'nodemailer';

export const ADMIN_APPROVAL_EMAIL = (
  process.env.ADMIN_APPROVAL_EMAIL || 'anil.prenew@gmail.com'
).trim();

export interface EmailDeliveryResult {
  delivered: boolean;
  channel: 'SMTP' | 'NOT_CONFIGURED';
  recipient: string;
  messageId?: string;
  error?: string;
}

function getAppBaseUrl(): string {
  return (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

function getSmtpTransporter() {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!host || !user || !pass) {
    return null;
  }
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
  });
}

export async function sendSystemEmail(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<EmailDeliveryResult> {
  const transporter = getSmtpTransporter();
  if (!transporter) {
    return {
      delivered: false,
      channel: 'NOT_CONFIGURED',
      recipient: params.to,
      error:
        'SMTP transport is not configured (set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM in server environment).',
    };
  }

  const from = (
    process.env.SMTP_FROM ||
    process.env.SMTP_USER ||
    'noreply@primerenewables.com.np'
  ).trim();

  try {
    const info = await transporter.sendMail({
      from: `PRIME CHARGE CSMS <${from}>`,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });
    return {
      delivered: true,
      channel: 'SMTP',
      recipient: params.to,
      messageId: info.messageId,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'SMTP delivery failed';
    console.error('[EMAIL] Failed to send transactional email:', message);
    return {
      delivered: false,
      channel: 'SMTP',
      recipient: params.to,
      error: message,
    };
  }
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendRegistrationApprovalNotification(params: {
  applicantName: string;
  applicantEmail: string;
  requestedRole: string;
  requestedAtIso: string;
  approvalToken: string;
}): Promise<EmailDeliveryResult> {
  const approvalUrl = `${getAppBaseUrl()}/?action=approve-registration&token=${encodeURIComponent(
    params.approvalToken
  )}`;
  const safeName = escapeHtml(params.applicantName);
  const safeEmail = escapeHtml(params.applicantEmail);
  const safeRole = escapeHtml(params.requestedRole.replace(/_/g, ' '));
  const safeTime = escapeHtml(params.requestedAtIso);

  return sendSystemEmail({
    to: ADMIN_APPROVAL_EMAIL,
    subject: `[PRIME CSMS] Registration Approval Required: ${params.applicantName}`,
    text: [
      'A new PRIME CHARGE CSMS registration request requires Super Administrator approval.',
      '',
      `Applicant Name: ${params.applicantName}`,
      `Email Address: ${params.applicantEmail}`,
      `Requested Role: ${params.requestedRole.replace(/_/g, ' ')}`,
      `Requested At (UTC): ${params.requestedAtIso}`,
      '',
      `Secure Single-Use Review Link (valid 24 hours): ${approvalUrl}`,
      '',
      'No CSMS access has been granted. Sign in as Super Administrator to approve or reject this request.',
    ].join('\n'),
    html: `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
        <h2 style="color:#c8102e;">PRIME CHARGE CSMS — Registration Approval Required</h2>
        <p>A new user has requested CSMS access and is awaiting Super Administrator approval:</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
          <tr><td style="padding:6px 0;color:#64748b;">Applicant Name</td><td style="padding:6px 0;font-weight:600;">${safeName}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Email Address</td><td style="padding:6px 0;font-weight:600;">${safeEmail}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Requested Role</td><td style="padding:6px 0;font-weight:600;">${safeRole}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Registration Time</td><td style="padding:6px 0;">${safeTime}</td></tr>
        </table>
        <p><a href="${approvalUrl}" style="display:inline-block;padding:10px 18px;background:#c8102e;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Review &amp; Approve Registration</a></p>
        <p style="font-size:12px;color:#64748b;">This single-use link expires in 24 hours and requires Super Administrator authentication.</p>
      </div>
    `,
  });
}

export async function sendAccountActivationEmail(params: {
  recipientName: string;
  recipientEmail: string;
  assignedRole: string;
  activationToken: string;
}): Promise<EmailDeliveryResult> {
  const activationUrl = `${getAppBaseUrl()}/?action=activate-account&token=${encodeURIComponent(
    params.activationToken
  )}`;
  const safeName = escapeHtml(params.recipientName);
  const safeRole = escapeHtml(params.assignedRole.replace(/_/g, ' '));

  return sendSystemEmail({
    to: params.recipientEmail,
    subject: '[PRIME CSMS] Your Account Has Been Approved — Activate Access',
    text: [
      `Hello ${params.recipientName},`,
      '',
      `Your PRIME CHARGE CSMS account (${params.assignedRole.replace(/_/g, ' ')}) has been approved by the Super Administrator.`,
      '',
      `Activate your account using this single-use link (valid 24 hours): ${activationUrl}`,
      '',
      'You can sign in only after completing activation.',
    ].join('\n'),
    html: `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
        <h2 style="color:#c8102e;">PRIME CHARGE CSMS — Account Approved</h2>
        <p>Hello ${safeName},</p>
        <p>Your registration for <strong>${safeRole}</strong> has been approved.</p>
        <p><a href="${activationUrl}" style="display:inline-block;padding:10px 18px;background:#0f172a;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Activate Account</a></p>
        <p style="font-size:12px;color:#64748b;">This single-use activation link expires in 24 hours.</p>
      </div>
    `,
  });
}

export async function sendPasswordRecoveryApprovalNotification(params: {
  userName: string;
  userEmail: string;
  requestedAtIso: string;
  approvalToken: string;
}): Promise<EmailDeliveryResult> {
  const reviewUrl = `${getAppBaseUrl()}/?action=approve-recovery&token=${encodeURIComponent(
    params.approvalToken
  )}`;
  const safeName = escapeHtml(params.userName);
  const safeEmail = escapeHtml(params.userEmail);
  const safeTime = escapeHtml(params.requestedAtIso);

  return sendSystemEmail({
    to: ADMIN_APPROVAL_EMAIL,
    subject: `[PRIME CSMS] Password Recovery Approval Required: ${params.userEmail}`,
    text: [
      'A password recovery request requires Super Administrator approval.',
      '',
      `User Name: ${params.userName}`,
      `Registered Email: ${params.userEmail}`,
      `Requested At (UTC): ${params.requestedAtIso}`,
      '',
      `Secure Review Link (valid 24 hours): ${reviewUrl}`,
      '',
      'A password reset link will only be issued to the user after your explicit approval.',
    ].join('\n'),
    html: `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
        <h2 style="color:#c8102e;">PRIME CHARGE CSMS — Password Recovery Approval</h2>
        <p>A user requested password recovery and requires your approval:</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
          <tr><td style="padding:6px 0;color:#64748b;">User Name</td><td style="padding:6px 0;font-weight:600;">${safeName}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Email Address</td><td style="padding:6px 0;font-weight:600;">${safeEmail}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Requested At</td><td style="padding:6px 0;">${safeTime}</td></tr>
        </table>
        <p><a href="${reviewUrl}" style="display:inline-block;padding:10px 18px;background:#c8102e;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Review Recovery Request</a></p>
      </div>
    `,
  });
}

export async function sendApprovedPasswordResetLinkEmail(params: {
  recipientName: string;
  recipientEmail: string;
  resetToken: string;
}): Promise<EmailDeliveryResult> {
  const resetUrl = `${getAppBaseUrl()}/?action=reset-password&token=${encodeURIComponent(
    params.resetToken
  )}`;
  const safeName = escapeHtml(params.recipientName);

  return sendSystemEmail({
    to: params.recipientEmail,
    subject: '[PRIME CSMS] Approved Password Reset Link',
    text: [
      `Hello ${params.recipientName},`,
      '',
      'Your password recovery request has been approved by the Super Administrator.',
      '',
      `Set a new password using this single-use link (expires in 15 minutes): ${resetUrl}`,
      '',
      'Never share this link. PRIME CSMS will never email your password.',
    ].join('\n'),
    html: `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
        <h2 style="color:#c8102e;">PRIME CHARGE CSMS — Reset Your Password</h2>
        <p>Hello ${safeName},</p>
        <p>Your password recovery request was approved. Use the button below to choose a new password:</p>
        <p><a href="${resetUrl}" style="display:inline-block;padding:10px 18px;background:#0f172a;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Reset Password</a></p>
        <p style="font-size:12px;color:#64748b;">This link expires in 15 minutes and can only be used once.</p>
      </div>
    `,
  });
}

export async function sendPasswordChangedConfirmationEmail(params: {
  recipientName: string;
  recipientEmail: string;
}): Promise<EmailDeliveryResult> {
  const safeName = escapeHtml(params.recipientName);
  return sendSystemEmail({
    to: params.recipientEmail,
    subject: '[PRIME CSMS] Password Changed Confirmation',
    text: [
      `Hello ${params.recipientName},`,
      '',
      'Your PRIME CHARGE CSMS password was successfully changed and all prior sessions have been signed out.',
      'If you did not authorize this change, contact the Super Administrator immediately.',
    ].join('\n'),
    html: `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
        <h2 style="color:#0f172a;">PRIME CHARGE CSMS — Password Updated</h2>
        <p>Hello ${safeName},</p>
        <p>Your account password was successfully updated and all previous sessions were invalidated.</p>
        <p style="font-size:12px;color:#64748b;">If you did not perform this change, contact your administrator immediately.</p>
      </div>
    `,
  });
}
