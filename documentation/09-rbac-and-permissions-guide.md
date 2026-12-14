# Role-Based Access Control (RBAC) & Permissions Guide

**Platform:** PRIME CHARGE CSMS – Prime Renewables Pvt. Ltd.  
**Enforcement Scope:** Backend Express middleware, PostgreSQL query scoping, WebSocket upgrade guards, and React frontend route/navigation/action guards.

---

## 1. Security Principle

PRIME CHARGE CSMS enforces **defense-in-depth RBAC**:
- Hiding UI buttons or sidebar items is strictly a usability layer, never a security boundary.
- Every protected API route validates the caller's signed JWT, checks `status === 'ACTIVE'` and `approvalStatus === 'APPROVED'`, verifies `tokenVersion` and token revocation status (`revoked_tokens`), evaluates explicit permission keys (`requirePermission(...)`), and enforces organization and station assignment boundaries (`resolveTenantScope` + `canAccessStation` / `filterByAssignedStations`).
- Direct browser URL navigation or hash/tab manipulation to unauthorized modules is blocked and redirected to the user's first permitted module.

---

## 2. Role Hierarchy

### Primary Operational Roles

| Role Code | Display Name | Scope | Purpose |
| :--- | :--- | :--- | :--- |
| `PLATFORM_SUPER_ADMIN` | Super Administrator | All organizations & all stations | Complete system governance, user/permission management, registration & password recovery approvals, stations, chargers, finance, login activity, and system configuration |
| `CPO_ADMIN` | Administrator | Assigned CPO organization & stations | Manage stations, physical chargers, operations, fleets, and permitted lower-privilege users within their organization |
| `STATION_MANAGER` | Station Manager | Explicitly assigned stations (`assignedStationIds`) | Manage assigned stations, monitor assigned chargers, review sessions, faults, and station operational reports |
| `OPERATIONS_OPERATOR` | Operator | Explicitly assigned stations (`assignedStationIds`) | Monitor assigned chargers, view sessions and OCPP logs, execute authorized operational remote commands |
| `FINANCE_MANAGER` | Finance | Organization financial records | View & manage payments, invoices, tariffs, revenue analytics, and financial/fleet billing reports; **zero** charger configuration, OCPP remote control, user administration, or login activity access |

### Supporting & Legacy Roles
- `PLATFORM_SUPPORT_ADMIN`: Cross-organization technical support & monitoring (cannot escalate to Super Admin or approve registrations/recovery).
- `MAINTENANCE_TECHNICIAN`: Fault diagnostics and maintenance ticketing for assigned stations.
- `FLEET_MANAGER`: Corporate fleet management, fleet operators, and fleet billing PDF reports.
- `CUSTOMER`: Mobile app EV driver role — strictly isolated from all CPO staff endpoints (`403 CPO_STAFF_REQUIRED`).

---

## 3. Complete 23-Permission Matrix

Defined centrally in `src/server/auth.ts` (`ALL_PERMISSIONS` & `ROLE_DEFAULT_PERMISSIONS`):

| Permission Key | Super Admin | Administrator | Station Manager | Operator | Finance |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `view_dashboard` | Yes | Yes | Yes | Yes | Yes |
| `view_stations` | Yes | Yes | Yes | Yes | No |
| `manage_stations` | Yes | Yes | Yes | No | No |
| `view_chargers` | Yes | Yes | Yes | Yes | No |
| `manage_chargers` | Yes | Yes | No | No | No |
| `send_ocpp_commands` | Yes | Yes | Yes | Yes | No |
| `view_ocpp_logs` | Yes | Yes | Yes | Yes | No |
| `view_sessions` | Yes | Yes | Yes | Yes | Yes |
| `manage_sessions` | Yes | Yes | Yes | Yes | No |
| `view_financials` | Yes | Yes | No | No | Yes |
| `manage_financials` | Yes | Yes | No | No | Yes |
| `view_customers` | Yes | Yes | Yes | No | Yes |
| `manage_customers` | Yes | Yes | No | No | No |
| `view_fleets` | Yes | Yes | Yes | No | Yes |
| `manage_fleets` | Yes | Yes | No | No | Yes |
| `view_maintenance` | Yes | Yes | Yes | Yes | No |
| `manage_maintenance` | Yes | Yes | Yes | No | No |
| `view_users` | Yes | Yes | No | No | No |
| `manage_users` | Yes | Yes | No | No | No |
| `manage_roles_permissions` | Yes | No | No | No | No |
| `approve_registrations` | Yes | No | No | No | No |
| `approve_password_recovery` | Yes | No | No | No | No |
| `view_login_activity` | Yes | Yes | No | No | No |

---

## 4. Configurable Permissions & Station Scoping

### 4.1 Per-User Custom Permissions (`users.customPermissions`)
- Super Administrators can tailor permissions for any user via `PATCH /api/users/:id/permissions` (`Users & Approvals` module).
- When `customPermissions` is empty (`[]`), the user inherits their role's default permission set.
- When `customPermissions` contains explicit keys, effective permissions are resolved cleanly from the allowlist of valid `ALL_PERMISSIONS`.

### 4.2 Station-Level Data Isolation (`users.assignedStationIds`)
- Roles scoped to specific sites (`STATION_MANAGER`, `OPERATIONS_OPERATOR`, `MAINTENANCE_TECHNICIAN`) can be restricted to one or more station UUIDs in `assignedStationIds`.
- Every operational query (`GET /api/dashboard`, `/api/stations`, `/api/chargers`, `/api/sessions`, `/api/ocpp/logs`, `/api/faults`, `/api/maintenance`) filters rows via `filterByAssignedStations(...)` and rejects direct ID access to unassigned stations with `403 Forbidden`.

---

## 5. Anti-Privilege-Escalation Protections

1. **No Self-Escalation:** Non-Super-Admin users cannot modify their own role, `customPermissions`, or `assignedStationIds`.
2. **Super Admin Exclusivity:** Only `PLATFORM_SUPER_ADMIN` can assign or revoke `PLATFORM_SUPER_ADMIN`, edit role permission overrides (`manage_roles_permissions`), or approve registration/password-recovery requests.
3. **Organization Isolation:** `CPO_ADMIN` users cannot create, view, or modify users belonging to another organization.
4. **Immediate Session Invalidation:** Suspending a user, revoking approval, or changing security credentials increments `tokenVersion` and rejects active JWTs immediately (`401`).

---

## 6. Read-Only Login Activity Ledger

The former "CPO Tenants & RBAC" view has been replaced by **Login Activity** (`src/components/modules/LoginActivityView.tsx` & `GET /api/auth/login-activities`):
- **Append-Only:** Records every `SUCCESSFUL` login, `FAILED` login attempt, and `LOGOUT` event in PostgreSQL (`login_activities`).
- **7 Display Columns:** `User Name | Email | Role | Login Date | Login Time | Last Login | Login Status`.
- **Search & Filters:** Filter chronologically by user/email search query, role, and status (`SUCCESSFUL`, `FAILED`, `LOGOUT`).
- **Immutable:** No `POST`, `PUT`, `PATCH`, or `DELETE` endpoints exist for modifying or deleting login activity records (`DELETE /api/auth/login-activities/:id` returns `404`).
