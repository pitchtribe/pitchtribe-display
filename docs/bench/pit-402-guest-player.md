# Guest player commissioning — NOT RUN ON HARDWARE

Base: PR #115, 09e6f9fe94812a0d1bb2ead01e363e2b48d6d0e0.
Proxy patch requires separate Security review before release. No deployment or merge performed.

Host verification: node --test app/test/portal.test.js app/test/play.test.js app/test/portal-play-proxy.test.js — 20 passed (2026-12-11).
The loopback upstream is port 8080 (standard image app port). Custom app ports require explicit wiring before use.

On each Pi 4 and Pi 5, record image revision, hardware model, OS/kernel, app SHA, phone OS/browser versions and redacted evidence:
1. Boot with WAN unplugged. Verify physical-button-only commissioning and unique device AP credentials using the private operator procedure; never include secrets in photos or logs.
2. Confirm pitchtribe and pitchtribe-portal service status, portal UID and db.json permission denial. Record redacted systemctl status and nft list ruleset, not environment files or credentials.
3. Connect two guest phones. Scan TV QR: URL only, http://10.42.0.1/play/. Confirm pages load with no external requests. Confirm independent cards, live calls, refresh/reconnect retention and auto/manual marking.
4. Submit valid and invalid claims; verify caller accepts/rejects and TV player count. Start new game and verify old cards become invalid.
5. From guest Wi-Fi verify port 8080 and staff LAN are unreachable. Through port 80 and 8082 verify /admin, /api/auth/me, /api/settings and traversal paths cannot return app/admin data. Verify the portal still handles captive probes and acceptance.
6. Keep SSE active for five minutes, disconnect/reconnect a phone, restart portal service and repeat. Confirm recovery and no leaked sockets. Check app-unavailable behavior returns 502.
7. Record mobile and TV screenshots without credentials, redacted service logs and pass/fail for each item. QA reviews user-facing flow; Security reviews proxy isolation. Do not mark hardware acceptance complete without observed evidence.
