# Real Physical EV Charger Connection & Configuration Guide

**Platform:** PRIME CHARGE CSMS – Prime Renewables Pvt. Ltd.  
**Protocols:** OCPP 1.6J and OCPP 2.0.1 over WebSocket (`wss://`)

---

## 1. Prerequisites

Before commissioning a physical EV charger on-site:
1. Ensure the target **Charging Station** has already been created under **Charging Stations** (with accurate Nepal GPS coordinates, installed kW capacity, transformer kVA rating, NEA grid connection details, and optional station photo).
2. Confirm the charger has outbound internet connectivity (4G/LTE SIM or Ethernet) with TCP port `443` (`wss://`) open to the CSMS host.
3. Verify the charger firmware supports **OCPP 1.6J** or **OCPP 2.0.1** over JSON/WebSocket.

---

## 2. Step-by-Step Charger Registration in CSMS

Navigate to **Chargers & OCPP -> Register Physical Charger** (requires `manage_chargers` permission) and enter all **12 physical hardware fields**:

| # | Field | Example Value | Notes |
| :---: | :--- | :--- | :--- |
| 1 | **Charger Name** | `Bay 1 – 120kW DC Fast Charger` | Human-friendly bay/unit label displayed on live HMI cards |
| 2 | **Charger ID / Code** | `PR-KTM-DC120-01` | Exact OCPP Charge Point Identity (no `:` character allowed) |
| 3 | **Manufacturer** | `ABB E-mobility` / `StarCharge` / `Huawei` | Hardware OEM name |
| 4 | **Model** | `Terra 124` | Hardware model number |
| 5 | **Serial Number & Firmware** | `SN-2026-0041` / `v1.6.12` | Hardware serial & installed firmware tag |
| 6 | **Communication Protocol** | `OCPP_JSON` or `OCPP_201_JSON` | Protocol bridge / transport format |
| 7 | **OCPP Version** | `1.6J` or `2.0.1` | Must match charger's configured OCPP profile |
| 8 | **CSMS Server WebSocket URL** | `wss://<your-csms-domain>/ocpp/PR-KTM-DC120-01` | Dedicated OCPP endpoint — **never** the web dashboard URL |
| 9 | **Assigned Station** | `Kathmandu Central Hub` | Parent station record |
| 10 | **Connector Gun Configuration** | Gun 1: `CCS2 (120 kW)`, Gun 2: `GBT (120 kW)` | Supports `CCS2`, `GBT`, `TYPE2` (1–4 guns) |
| 11 | **Electrical Specs** | AC Input `120 kW`, DC Output `120 kW`, `1000 V`, `250 A` | Rated electrical nameplate values |
| 12 | **Visibility, Auth & Photo** | Public/Private toggle, 16+ char Basic Auth password, Charger image | Controls Prime Charge mobile app visibility & OCPP Security Profile 1/2 |

### Authentic Initial Status
Immediately upon saving, the charger is stored with:
- `communicationStatus = 'OFFLINE'`
- `wsConnected = false`
- `lastCommunicationAt = null`

The CSMS **never** marks a charger `ONLINE` until the physical charger completes a real OCPP WebSocket handshake.

---

## 3. Configuring the Physical Charger (OEM Web UI / Commissioning Tool)

Open the charger manufacturer's local commissioning portal or engineering tool and configure:

1. **Central System / CSMS URL:**
   - **URL Base (if charger appends ID automatically):** `wss://<your-csms-domain>/ocpp/`
   - **Full URL (if charger requires full path):** `wss://<your-csms-domain>/ocpp/<chargerCode>`
   - **Important:** Do **not** enter `https://<your-csms-domain>` (that is the human web portal, not the OCPP WebSocket listener).
2. **Charge Point Identity / Box ID:** Enter the exact `chargerCode` registered in Step 2 (case-sensitive).
3. **OCPP Protocol Version:** Select `OCPP 1.6-J` (`ocpp1.6`) or `OCPP 2.0.1` (`ocpp2.0.1`).
4. **Security Profile & Authentication (Recommended):**
   - Enable **TLS (`wss://`)** (Security Profile 2).
   - Set **Basic Auth Username** = `<chargerCode>`.
   - Set **Basic Auth Password** = the exact 16+ character password provisioned in PRIME CHARGE CSMS.
5. **Recommended OCPP Parameters:**
   - `HeartbeatInterval`: `60` seconds
   - `MeterValueSampleInterval`: `15` seconds
   - `MeterValuesSampledData`: `Energy.Active.Import.Register,Power.Active.Import,Voltage,Current.Import,SoC,Temperature`
   - `WebSocketPingInterval`: `30` seconds
6. **Save & Reboot Charger.**

---

## 4. Verifying Live Connection in CSMS

1. Open **OCPP Terminal & Logs** and filter by the `chargerCode`.
2. Confirm an incoming `BootNotification` (`IN`) frame followed by an outgoing `Accepted` (`OUT`) response, plus `StatusNotification` frames for every connector.
3. Return to **Chargers & OCPP**:
   - Status badge changes from `OFFLINE` to **`ONLINE`**.
   - `Last Communication` timestamp updates live with every `Heartbeat` and `MeterValues` packet.
   - Each gun card displays real connector state (`AVAILABLE`, `PREPARING`, `CHARGING`, `FAULTED`).
4. Toggle **Public / Private** in Station Details & Live Status:
   - **Public:** Charger appears in the Prime Charge mobile app for EV drivers.
   - **Private:** Hidden from public mobile app discovery (restricted to internal/fleet/commissioning use).

---

## 5. Troubleshooting Connection Errors

PRIME CHARGE CSMS persists the most recent connection error on each charger (`lastConnectionError`) and logs rejections in **Audit Logs**:

| Symptom / `lastConnectionError` | Root Cause | Resolution |
| :--- | :--- | :--- |
| Charger stays `OFFLINE`, zero logs | Firewall/SIM blocks `wss://` port 443, wrong URL (`https://` instead of `wss://`), or DNS failure | Verify charger network connectivity and confirm exact `wss://<domain>/ocpp/<chargerCode>` |
| `HTTP 401 Unauthorized` / `INVALID_OCPP_CREDENTIALS` | Basic Auth username or password mismatch | Re-provision password in CSMS (`OCPP Credentials`) and re-enter identically on the charger |
| `HTTP 404` / Unregistered Charge Point | `chargerCode` in charger URL does not match registered code in CSMS | Check exact spelling/case and verify no trailing slash or `:` character |
| `Subprotocol mismatch` | Charger requested `ocpp1.5` or omitted `Sec-WebSocket-Protocol` | Set charger to OCPP `1.6J` (`ocpp1.6`) or `2.0.1` (`ocpp2.0.1`) |
| `TLS required` (`OCPP_REQUIRE_TLS=true`) | Charger attempted plaintext `ws://` in production | Switch charger URL to `wss://` and verify CA certificate bundle on charger firmware |
| Frequent `ONLINE -> OFFLINE` flapping | Weak cellular signal or aggressive NAT idle timeout | Lower `WebSocketPingInterval` to `25–30s` and check 4G antenna RSSI |
