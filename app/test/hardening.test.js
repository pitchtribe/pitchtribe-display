'use strict';
/* The hardening in deploy/ and image/ is all configuration: nothing imports it,
   so nothing would notice if it drifted. These tests pin the decisions that are
   easy to "improve" into an outage — tightening the service until the dashboard
   can't bind port 80, or hardening SSH until no club can get in. Each one says
   what breaks if it fails. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
/** Without comment lines — these files explain in comments what they don't do,
    so "is this setting absent?" has to be asked of the instructions only. */
const code = (p) => read(p).split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');

/** The [Service] directives of a unit, as a list of [key, value] pairs. */
function serviceDirectives(unit) {
  const out = [];
  let section = '';
  for (const raw of unit.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('#') || !line) continue;
    if (line.startsWith('[')) { section = line; continue; }
    if (section !== '[Service]') continue;
    const eq = line.indexOf('=');
    if (eq > 0) out.push([line.slice(0, eq).trim(), line.slice(eq + 1).trim()]);
  }
  return out;
}
const directive = (pairs, key) => pairs.filter(([k]) => k === key).map(([, v]) => v);

test('dashboard service: keeps the one capability it needs to serve port 80', () => {
  const pairs = serviceDirectives(read('deploy/pitchtribe.service'));
  // The dashboard runs as the unprivileged "pitchtribe" user on port 80. Drop
  // this capability — an empty CapabilityBoundingSet is the usual mistake — and
  // the service fails to start on every club's Pi.
  assert.deepEqual(directive(pairs, 'AmbientCapabilities'), ['CAP_NET_BIND_SERVICE']);
  assert.deepEqual(directive(pairs, 'CapabilityBoundingSet'), ['CAP_NET_BIND_SERVICE']);
  assert.equal(directive(pairs, 'User')[0], 'pitchtribe');
});

test('dashboard service: no MemoryDenyWriteExecute, which would stop Node starting', () => {
  const pairs = serviceDirectives(read('deploy/pitchtribe.service'));
  // V8 maps its JIT pages write-then-execute. This directive looks like free
  // hardening and makes Node exit immediately.
  assert.deepEqual(directive(pairs, 'MemoryDenyWriteExecute'), []);
});

test('dashboard service: ProcSubset stays off, and the nft call keeps its own process', () => {
  const pairs = serviceDirectives(read('deploy/pitchtribe.service'));
  // ProcSubset=pid hides everything in /proc except process directories. It is
  // left off because it buys little (information disclosure only — other
  // processes are already hidden by ProtectProc=invisible) and cannot be
  // verified without booting a card.
  assert.deepEqual(directive(pairs, 'ProcSubset'), []);

  // The /proc/net/arp read and the `nft` call live in the portal, which runs as
  // its own service with CAP_NET_ADMIN — not in the dashboard. If either ever
  // moves into the dashboard, that unit needs the capability and this sandbox
  // has to be revisited, so pin where they run.
  assert.match(read('app/portal-server.js'), /createPortalApp/);
  assert.ok(!/createPortalApp/.test(read('app/lib/app.js')),
    'the dashboard must not host the portal app: it has no CAP_NET_ADMIN for nft');
  const portalUnit = serviceDirectives(read('deploy/portal/pitchtribe-portal.service'));
  assert.deepEqual(directive(portalUnit, 'AmbientCapabilities'), ['CAP_NET_ADMIN']);
  // ...and the portal is the one service that must keep /proc readable.
  assert.deepEqual(directive(portalUnit, 'ProcSubset'), []);
});

test('dashboard service: netlink stays, so Settings → About can list addresses', () => {
  const pairs = serviceDirectives(read('deploy/pitchtribe.service'));
  const families = directive(pairs, 'RestrictAddressFamilies')[0].split(/\s+/);
  // os.networkInterfaces() reads the interfaces over a netlink socket.
  for (const want of ['AF_UNIX', 'AF_INET', 'AF_INET6', 'AF_NETLINK']) {
    assert.ok(families.includes(want), `RestrictAddressFamilies must keep ${want}`);
  }
});

test('dashboard service: the club data folder is the only writable path', () => {
  const pairs = serviceDirectives(read('deploy/pitchtribe.service'));
  assert.deepEqual(directive(pairs, 'ProtectSystem'), ['strict']);
  assert.deepEqual(directive(pairs, 'ReadWritePaths'), ['/var/lib/pitchtribe']);
  // /opt/pitchtribe must not be writable: the dashboard should not be able to
  // rewrite the code that serves it.
  for (const [, v] of pairs.filter(([k]) => k === 'ReadWritePaths')) {
    assert.ok(!v.includes('/opt/pitchtribe'), 'the app directory must stay read-only');
  }
});

test('dashboard service: the expected sandbox is actually switched on', () => {
  const pairs = serviceDirectives(read('deploy/pitchtribe.service'));
  for (const key of ['NoNewPrivileges', 'ProtectHome', 'PrivateTmp', 'PrivateDevices',
    'ProtectKernelTunables', 'ProtectKernelModules', 'ProtectKernelLogs', 'ProtectControlGroups',
    'ProtectClock', 'ProtectHostname', 'RestrictSUIDSGID', 'RestrictRealtime',
    'RestrictNamespaces', 'LockPersonality', 'RemoveIPC']) {
    assert.deepEqual(directive(pairs, key), ['true'], `${key} should be true`);
  }
  assert.deepEqual(directive(pairs, 'SystemCallFilter'), ['@system-service']);
  assert.deepEqual(directive(pairs, 'SystemCallArchitectures'), ['native']);
  assert.deepEqual(directive(pairs, 'ProtectProc'), ['invisible']);
  assert.deepEqual(directive(pairs, 'UMask'), ['0077']);
});

test('SSH hardening: leaves the only way in that the dashboard offers', () => {
  const conf = read('deploy/ssh/10-pitchtribe-hardening.conf');
  const settings = conf.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
  // Settings → Remote access works by setting a password for the login
  // (app/bin/remote-access.js calls chpasswd), so password logins must stay on.
  assert.ok(!settings.some((l) => /^\s*PasswordAuthentication\b/i.test(l)),
    'must not touch PasswordAuthentication — remote access sets a password');
  // The docs tell people to run `ssh yourname@pitchtribe.local`, which is port 22.
  assert.ok(!settings.some((l) => /^\s*Port\b/i.test(l)),
    'must not move the SSH port — the setup docs use the default');
  assert.ok(settings.some((l) => /^\s*PermitRootLogin\s+no\b/i.test(l)));
  assert.ok(settings.some((l) => /^\s*PermitEmptyPasswords\s+no\b/i.test(l)));
  assert.ok(settings.some((l) => /^\s*MaxAuthTries\s+3\b/i.test(l)));
});

test('installer: SSH hardening is installed, validated, and never starts SSH', () => {
  const sh = read('deploy/install.sh');
  assert.match(sh, /sshd_config\.d\//);
  assert.match(sh, /10-pitchtribe-hardening\.conf/);
  // A config sshd refuses to parse would make the Pi unreachable, so the
  // installer checks it and backs its own file out.
  assert.match(sh, /sshd -t/);
  // ...but only backs it out when sshd names our file. `sshd -t` also fails
  // when there are no host keys, which is every fresh image, and reverting on
  // that would drop this hardening from every card we build.
  assert.match(sh, /sshd -t 2>&1 \| grep -q '10-pitchtribe-hardening/);
  // Hardening SSH must not be what switches remote access on.
  assert.match(sh, /systemctl is-active --quiet ssh\.service/);
});

// A real Raspberry Pi OS (Trixie) Lite cmdline.txt, as the image build finds it.
const STOCK_CMDLINE = 'console=serial0,115200 console=tty1 root=PARTUUID=2ca9f1b7-02 rootfstype=ext4'
  + ' fsck.repair=yes rootwait quiet init=/usr/lib/raspberrypi-sys-mods/firstboot';

/** Runs image/harden-cmdline.sh over a cmdline.txt and returns the whole file. */
function hardenCmdline(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-cmdline-'));
  const file = path.join(dir, 'cmdline.txt');
  fs.writeFileSync(file, contents);
  const r = spawnSync('bash', [path.join(ROOT, 'image', 'harden-cmdline.sh'), file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return fs.readFileSync(file, 'utf8');
}

test('image: the boot console moves off the screen the club can see', () => {
  const out = hardenCmdline(`${STOCK_CMDLINE}\n`);
  const params = out.trim().split(' ');
  // This is the fix for a card that showed boot text on the TV: on a stock
  // image the kernel console is tty1, which is the HDMI output, and the first
  // boot writes to it for a while (resize, reboot, cloud-init) before the kiosk
  // takes the screen.
  assert.deepEqual(params.filter((p) => p.startsWith('console=')), ['console=tty3']);
  // config.txt sets enable_uart=0, so a serial console cannot work anyway.
  assert.ok(!out.includes('serial0'), 'no serial console: enable_uart=0 turns that port off');
  for (const param of ['quiet', 'loglevel=3', 'logo.nologo', 'vt.global_cursor_default=0']) {
    assert.ok(params.includes(param), `cmdline.txt should set ${param}`);
  }
  // Everything the card needs to boot has to survive untouched — the root
  // filesystem, the filesystem repair, and the first-boot resize.
  for (const param of ['root=PARTUUID=2ca9f1b7-02', 'rootfstype=ext4', 'fsck.repair=yes', 'rootwait',
    'init=/usr/lib/raspberrypi-sys-mods/firstboot']) {
    assert.ok(params.includes(param), `cmdline.txt must keep ${param}`);
  }
  assert.ok(!params.includes('fsck.mode=skip') && !params.includes('noswap'));
});

test('image: cmdline.txt stays one line, and rewriting it twice changes nothing', () => {
  // The bootloader reads the first line of cmdline.txt and ignores the rest, so
  // anything on a second line is silently dropped. A line-wise regex replace is
  // the classic way to get that wrong.
  const once = hardenCmdline(`${STOCK_CMDLINE}\n`);
  assert.equal(once.split('\n').filter(Boolean).length, 1, 'cmdline.txt must stay one line');
  assert.equal(hardenCmdline(once), once, 'running the build twice must not append anything');
  assert.ok(!/sed -i.*cmdline\.txt/.test(code('image/build.sh')), 'do not rewrite cmdline.txt line-wise');
});

test('image: no read-only root, and the filesystem check stays on', () => {
  const sh = code('image/build.sh');
  // The club's whole configuration — database, media, backups — lives in
  // /var/lib/pitchtribe on the root filesystem. An overlay root would throw it
  // away on every reboot.
  assert.ok(!/enable_overlayfs/.test(sh), 'an overlay root would discard all club data');
  assert.ok(!/enable_bootro/.test(sh));
  // These cards get unplugged rather than shut down; the boot-time check is
  // what repairs the filesystem afterwards.
  assert.ok(!/fsck\.mode=skip/.test(sh));
});

test('image: boot hardening is applied', () => {
  const sh = read('image/build.sh');
  assert.match(sh, /enable_uart=0/);
  assert.match(sh, /dtoverlay=disable-bt/);
  assert.match(sh, /disable_splash=1/);
  // The quiet boot itself is image/harden-cmdline.sh, exercised above; the build
  // has to actually call it, or none of it reaches the card.
  assert.match(sh, /harden-cmdline\.sh" "\$CMDLINE"/);
});

test('image: the hub variant enables portal by default; the pitft28 extra-screen variant disables it', () => {
  // A hub card built without portal support has a full Guest Wi-Fi page in the
  // dashboard with nothing on the Pi to carry it out. The PiTFT extra-screen
  // variant skips the portal entirely — it has no local dashboard and no
  // need for guest Wi-Fi.
  const sh = read('image/build.sh');
  assert.match(sh, /INSTALL_PORTAL="\$\{PITCHTRIBE_PORTAL:-1\}"/,
    'hdmi hub variant must default INSTALL_PORTAL to 1 so portal files land on the card');
  assert.match(sh, /INSTALL_PORTAL=0/,
    'pitft28 extra-screen variant must set INSTALL_PORTAL=0 — it has no local dashboard');
});

test('installer: the guest Wi-Fi part is inert until the dashboard switches it on', () => {
  const sh = code('deploy/install.sh');
  // dnsmasq's stock configuration answers DHCP and DNS on every interface. On a
  // club's network that is a second, unasked-for DHCP server, so it must only
  // run with the guest-only configuration pitchtribe-portal-apply writes.
  assert.match(sh, /systemctl disable dnsmasq\.service/);
  assert.match(sh, /systemctl mask hostapd\.service/);
  // ...and it checks the files afterwards. `systemctl disable` writes its result
  // to stderr, so a suppressed failure here looks exactly like success, and the
  // consequence is a second DHCP server on every club's network.
  assert.match(sh, /multi-user\.target\.wants\/\$unit/);
  assert.match(sh, /ln -sfn \/dev\/null \/etc\/systemd\/system\/hostapd\.service/);
  for (const unit of ['dnsmasq.service', 'hostapd.service', 'pitchtribe-portal.service']) {
    assert.ok(!new RegExp(`systemctl (disable|mask) ${unit.replace('.', '\\.')}[^\\n]*2>/dev/null`).test(sh),
      `do not hide what systemctl says about ${unit}: the build log is the only place it shows`);
  }
  // pitchtribe-portal.service binds the guest bridge address, which exists only
  // while guest Wi-Fi is on. Enabled for boot it would restart every three
  // seconds forever on every card that never turns guest Wi-Fi on.
  assert.ok(!/systemctl enable [^\n]*\bpitchtribe-portal\.service/.test(sh),
    'pitchtribe-portal.service must be started by pitchtribe-portal-apply, after the bridge is up');
  assert.match(sh, /systemctl enable pitchtribe-portal-apply\.service pitchtribe-portal-apply\.path/);
  assert.match(read('deploy/portal/portal-apply.sh'), /systemctl restart pitchtribe-portal\.service/);
});

test('no firewall is installed, because the guest portal already runs nftables', () => {
  // UFW and the portal's nftables ruleset would fight over the same tables, and
  // a deny-incoming default without holes for mDNS, DHCP and DNS breaks both
  // http://pitchtribe.local and the guest Wi-Fi. See deploy/portal/portal-apply.sh.
  assert.ok(!/\bufw\b/.test(code('deploy/install.sh')), 'do not add UFW alongside the portal nftables rules');
  assert.match(read('deploy/install.sh'), /nftables/);
});

test('HTTPS: the service is told its port, and the certificate lives where it can be written', () => {
  const unit = read('deploy/pitchtribe.service');
  const pairs = serviceDirectives(unit);
  // The dashboard binds 443 as well as 80, with the same single capability.
  assert.ok(directive(pairs, 'Environment').includes('HTTPS_PORT=@HTTPS_PORT@'),
    'without HTTPS_PORT the dashboard serves plain http only');
  assert.match(code('deploy/install.sh'), /s\|@HTTPS_PORT@\|\$HTTPS_PORT\|g/,
    'the installer must substitute @HTTPS_PORT@, or systemd refuses the unit');
  // app/lib/tls.js writes the key under DATA_DIR, which is the only writable
  // path in the sandbox. Move it anywhere else and HTTPS never starts.
  assert.deepEqual(directive(pairs, 'ReadWritePaths'), ['/var/lib/pitchtribe']);
  assert.match(read('app/lib/tls.js'), /path\.join\(dataDir, 'tls'\)/);
});

test('support access: the expiry timer is installed, enabled and started', () => {
  // This is what makes "it expires" true rather than a hope. Without the timer
  // on the card, a support session only ends if somebody opens the dashboard
  // and taps the button — which is exactly the open-ended access we are
  // avoiding. All three steps matter: installed, enabled for the next boot,
  // and started on this one.
  const install = code('deploy/install.sh');
  assert.match(install, /pitchtribe-support-expire\.timer" \/etc\/systemd\/system\//, 'the timer file must be installed');
  assert.match(install, /systemctl enable[^\n]*(\n[^\n]*)*pitchtribe-support-expire\.timer/, 'enable it, or it is gone after a reboot');
  assert.match(install, /start_now start[^\n]*(\n[^\n]*)*pitchtribe-support-expire\.timer/, 'start it, or expiry waits for a reboot');

  const timer = read('deploy/remote-access/pitchtribe-support-expire.timer');
  const t = timer.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  assert.match(t, /Unit=pitchtribe-remote-access@support-expire\.service/, 'it must call the helper action that signs Connect out');
  assert.match(t, /OnUnitActiveSec=/, 'without a repeat it fires once and never again');
  // This, and not Persistent=, is what makes "a card that was off past its
  // expiry comes back expired" true: nothing is being caught up on, the first
  // run after boot simply compares the clock to the recorded expiry. (Persistent=
  // applies to OnCalendar= timers only, so it would be a no-op here — delete
  // OnBootSec and the guarantee goes with it.)
  assert.match(t, /OnBootSec=/, 'a card that was off past its expiry must come back expired, not usable');
  assert.ok(!/Persistent=/.test(t), 'Persistent= does nothing without OnCalendar= and would only mislead');
  assert.match(t, /WantedBy=timers\.target/);
  /* And OnBootSec= aims the first run of all at the moment the clock is least
     trustworthy: a Pi has no RTC, fake-hwclock saves hourly, and a card that
     was unplugged comes back up to an hour behind. Waiting for timesyncd costs
     a few seconds of a five-minute cadence. (The helper does not depend on
     this — it checks timesyncd's marker itself — but a run that happens after
     the clock is right is a run that does not have to.) */
  assert.match(t, /After=time-sync\.target/, 'the first run after boot must not race the clock');

  /* Type=oneshot disables TimeoutStartSec= by default, so without this the unit
     has no overall bound — and while it is `activating`, OnUnitActiveSec= never
     starts the next run. One hung syscall in the helper therefore stopped
     support access expiring at all, which is the one failure this feature may
     not have. */
  const svc = read('deploy/remote-access/pitchtribe-remote-access@.service');
  const timeout = Number((svc.match(/^TimeoutStartSec=(\d+)$/m) || [])[1]);
  assert.ok(Number.isFinite(timeout), 'Type=oneshot has no start timeout unless one is given');
  assert.ok(timeout >= 430 && timeout <= 900,
    'above the longest legitimate run (one rpi-connect call per login at 30s, plus the waits), and still a bound');
});

test('support access: what bounds a session is kept where the dashboard cannot write it', () => {
  /* The status file is in DATA_DIR, which belongs to the dashboard's own user —
     and app/bin/backup.js chowns everything in DATA_DIR to that user after a
     restore. If that file were what the expiry timer read, the unprivileged
     account serving the dashboard could grant itself an endless support
     session, and losing the file would leave one running invisibly. So the
     authority lives in root's own directory and the device is asked directly. */
  const install = code('deploy/install.sh');
  assert.match(install, /STATE_DIR=\/var\/lib\/pitchtribe-remote-access/, 'a directory of its own, outside DATA_DIR');
  assert.match(install, /install -d -o root -g root -m 0700 "\$STATE_DIR"/, 'root alone, and not readable by anyone else');
  assert.match(read('deploy/remote-access/pitchtribe-remote-access@.service'), /Environment=STATE_DIR=\/var\/lib\/pitchtribe-remote-access/);

  const helper = read('app/bin/remote-access.js');
  // The timer reads the session record, never the mirror in DATA_DIR.
  const expiry = helper.split('function supportExpire(o,')[1].split('\n}')[0];
  assert.match(expiry, /sessionState\(o\)/, 'expiry must be decided from the record root owns');
  const judge = helper.split('function sessionState(o) {')[1].split('\n}')[0];
  assert.match(judge, /readSessionRecord\(o\)/, 'which reads root’s record');
  assert.match(judge, /sessionBounds\(session, o\.now\(\), writtenAtMs, clockSynced\(o\)\)/,
    'and judges it, with the clock’s own trustworthiness part of the judgement');
  assert.ok(!/remote-access-status\.json/.test(expiry), 'the expiry must not be decided from the status mirror');
  // And it is decided before anything in DATA_DIR is so much as looked at —
  // including whether a name there exists, which was an `existsSync` on an
  // object the dashboard's user chooses the *kind* of.
  assert.ok(!/file\(o,/.test(expiry.split('supportOff(')[0]), 'nothing in DATA_DIR may be read before the session is judged');
  assert.ok(!/existsSync/.test(expiry), 'and nothing there may be stat-ed before it either');
  // And the length is bounded again here, because this is the path an edited
  // or corrupted record walks through — the allow-list on the way in is not it.
  assert.match(helper, /expires - started > SUPPORT_MAX_MS/, 'a far-future expiry must not buy an unbounded session');
  assert.match(helper, /const SUPPORT_MAX_MS = Math\.max\(\.\.\.SUPPORT_HOURS\)/);
  // A clock that falls behind the record is bounded too: without this, a
  // one-hour session stays valid for as long as the clock sits before its end,
  // and a Pi with no RTC boots with a stale one.
  assert.match(helper, /t < started - CLOCK_SLACK_MS/, 'the clock must be checked against the start, not only the expiry');
  // The mirror is not world-readable, and not readable by group pitchtribe
  // either: during the sign-in window it holds the verification code, and
  // pairing the Pi to somebody else's Raspberry Pi ID instead of the club's is
  // the one thing that code must not allow. The captive portal's user is in
  // group pitchtribe, so the mirror gets a group whose only member is the
  // dashboard — see the install.sh assertions below.
  assert.match(helper, /writeJson\(o, f, next, \{ mode: 0o640, gid \}\)/, 'the status mirror is 0640, to a group it is given');
  assert.match(helper, /writeJson\(o, f, session, \{ mode: 0o600 \}\)/, 'the session record is root-only');
});

test('support access: nothing in DATA_DIR can steer a write root makes', () => {
  /* The authority moved out of DATA_DIR, but root still wrote *through* a path
     in DATA_DIR to maintain the mirror — and the dashboard's own user can
     create names there. A symlink at `remote-access-status.json.tmp` had root
     write a forged session into STATE_DIR on its behalf, which put the bound
     back in the hands of the one account this whole arrangement distrusts (and
     pointed anywhere else, let it clobber any file on the card as root).
     Both halves of the fix are asserted here: the write cannot be redirected,
     and the mirror's content cannot be chosen. */
  const helper = read('app/bin/remote-access.js');
  const writeJson = helper.split('function writeJson(')[1].split('\n}')[0];
  /* `recursive` as well as `force`, because the kind of object at that name is
     the dashboard user's to choose too: rmSync without it throws EISDIR on a
     directory, and O_EXCL then gets EEXIST, so one `mkdir` broke every status
     run from then on — persistently, with no race to win. */
  assert.match(writeJson, /fs\.rmSync\(tmp, \{ force: true, recursive: true \}\)/, 'unlink a link — or a directory — at that name rather than following it');
  assert.match(writeJson, /clearObstruction\(o, f\)/, 'and clear the destination too: rename\\(2\\) will not replace a directory');
  assert.match(writeJson, /O_EXCL/, 'write only a file we have just created ourselves');
  assert.match(writeJson, /O_NOFOLLOW/, 'and never through a link planted in the moment in between');
  assert.match(writeJson, /fs\.fchmodSync\(fd, mode\)/, 'mode on the descriptor: a path can change meaning between two calls');
  assert.match(writeJson, /fs\.fchownSync\(fd, 0, gid\)/, 'and so can the owner');
  assert.ok(!/fs\.chmodSync\(tmp/.test(writeJson), 'no path-based chmod');
  assert.ok(!/'chgrp'/.test(helper), 'no path-based chgrp either');
  assert.ok(!/openSync\(tmp, 'w'/.test(writeJson), "'w' keeps somebody else's inode and ignores the mode it is given");
  // The mirror is untrusted input, so only named keys come back out of it.
  assert.ok(!/\.\.\.prev,/.test(helper), 'the mirror’s keys must not be spread back into what root writes');
  assert.match(helper, /function keepFromMirror\(prev\) \{/);
  assert.match(helper, /\.\.\.keepFromMirror\(prev\),/);
});

test('support access: the expiry is not gated on anything that can fail', () => {
  /* A lock the helper could not create — a full card, or a filesystem
     remounted read-only, which is what a signage Pi that is unplugged rather
     than shut down eventually does — used to stop the expiry run before it
     looked at whether a session had run out. Signing out is a few D-Bus calls
     and an unlink; it does not need the lock, and "support access stopped
     expiring because of ENOSPC" is the one failure this feature must not have. */
  const helper = read('app/bin/remote-access.js');
  const main = helper.split('function main(command, o = defaults()) {')[1].split('\n}')[0];
  assert.match(main, /takeLock\(o\)/);
  assert.match(main, /support-expire'\) return supportExpire\(o, \{ locked: Boolean\(release\) \}\)/,
    'the expiry runs whether or not the lock was taken');
  assert.ok(!/throw/.test(helper.split('function takeLock(o) {')[1].split('\n}')[0]),
    'taking the lock must not throw: every errno has to end up as "could not take it"');
  /* And the lock is only ever stolen from a holder that is *gone*, which is a
     question for the kernel and not for the clock. Age alone was wrong by
     construction: a helper makes one rpi-connect call per login on the card and
     each can sit on EXEC_TIMEOUT_MS, so the longest legitimate hold runs to
     minutes — well past the 150s that used to count as dead. */
  assert.match(helper, /if \(!pidAlive\(o, holder\) && age > LOCK_GRACE_MS\)/, 'steal from a holder that is gone');
  // Read the two constants out of the source, since neither is exported.
  const ms = (name) => {
    const expr = helper.match(new RegExp(`const ${name} = ([^;]+);`))[1].replace(/_/g, '');
    // Only ever `30000` or `15 * 60000`; anything else should fail loudly here.
    const [a, b = 1] = expr.split('*').map((n) => Number(n.trim()));
    assert.ok(Number.isFinite(a * b), `${name} is not a number of milliseconds: ${expr}`);
    return a * b;
  };
  assert.ok(ms('LOCK_STALE_MS') > 6 * ms('EXEC_TIMEOUT_MS'),
    'and the mtime backstop must sit above the longest legitimate hold, not below it');
  assert.match(helper, /if \(Date\.now\(\) >= deadline\) return null;/, 'and give up on the deadline, rather than stealing');
  assert.match(helper, /if \(lockPid\(o\) === process\.pid\) fs\.rmSync\(lock/, 'release our own lock and nobody else’s');
});

test('support access: the verification code is readable by the dashboard and nothing else', () => {
  /* 0644 was world-readable. 0640 root:pitchtribe was not enough either: the
     captive portal's user joins group pitchtribe to reach DATA_DIR/portal, and
     that is the one process guests on an untrusted network can reach. There is
     no mode that distinguishes two members of one group, so the mirror gets a
     group of its own with one member in it. */
  const install = code('deploy/install.sh');
  assert.match(install, /MIRROR_GROUP=pitchtribe-dashboard/, 'a group of its own for the status mirror');
  assert.match(install, /groupadd --system "\$MIRROR_GROUP"/);
  assert.match(install, /usermod -a -G "\$MIRROR_GROUP" "\$SVC_USER"/, 'with the dashboard’s user in it');
  assert.match(install, /\[\[ -z "\$mirror_extra" \]\]/,
    'and a check that nothing else ever joins it — group pitchtribe was narrow once too');
  /* Which stops the install rather than warning, because a warning in installer
     output on a Pi nobody is watching is not a control — but with a documented
     way through, so that the next person who legitimately needs a member makes
     a decision instead of editing this script. */
  assert.match(install, /PITCHTRIBE_ALLOW_MIRROR_GROUP_MEMBERS/, 'with an explicit override for a deliberate member');
  assert.match(install, /\|\| die "group \$MIRROR_GROUP must contain only/, 'and it is still fatal by default');
  assert.match(read('deploy/remote-access/pitchtribe-remote-access@.service'), /Environment=MIRROR_GROUP=pitchtribe-dashboard/);

  const helper = read('app/bin/remote-access.js');
  // A used code does not outlive its use, and never reaches `last`, which the
  // mirror keeps long after the session has ended.
  assert.match(helper, /if \(next\.signedIn\) next\.signin = null;/, 'the code goes once it has been used');
  const message = helper.split("action: 'support-enable',")[1].split('},')[0];
  assert.ok(!/signin\.url/.test(message), 'and the link does not go into last.message, which persists');
  // The sign-in output is root's file to name, in root's own directory.
  assert.match(helper, /signinDir: process\.env\.SIGNIN_DIR \|\| '\/run\/pitchtribe-remote-access'/);
  assert.match(read('deploy/remote-access/pitchtribe-remote-access@.service'),
    /Environment=SIGNIN_DIR=\/run\/pitchtribe-remote-access/);
  const reader = helper.split('function readSigninLog(log) {')[1].split('\n}')[0];
  assert.match(reader, /O_NOFOLLOW/, 'the sign-in log is read without following a link');
  assert.match(reader, /fs\.fstatSync\(fd\)\.uid === log\.owner/, 'and only if it is still the file we handed over');
});

test('support access: Raspberry Pi Connect is never run as root', () => {
  // rpi-connect is a per-user service. Running it as root would both fail and
  // put a remote shell service in the one account that can change anything, so
  // every call drops to the club's own login. The unit is root only because it
  // also switches SSH on and off.
  const helper = read('app/bin/remote-access.js');
  // Every invocation is built by connectArgs() and nothing else, so there is
  // one place to get this right. (`command -v rpi-connect` is a lookup, not an
  // invocation — asking whether a file is on PATH as root changes nothing.)
  const built = helper.match(/'rpi-connect'/g) || [];
  assert.equal(built.length, 1, 'rpi-connect should only ever be invoked through connectArgs()');
  assert.match(helper, /function userEnv\(user\) {\s*\n\s*return \['-u', user\.name, '--', 'env',/,
    'userEnv must drop to the named user');
  assert.match(helper, /function connectArgs\(user, args, wrap = \[\]\) {\s*\n\s*return \[\.\.\.userEnv\(user\), \.\.\.wrap, 'rpi-connect'/,
    'every rpi-connect call is built on userEnv');
  // And both things that run it — the synchronous calls and the sign-in unit —
  // hand that argument list to runuser.
  const runs = helper.match(/o\.exec\(\s*'[^']+'[^\n]*connectArgs\(/g) || [];
  assert.equal(runs.length, 2, 'expected exactly the status/on/off and signin call sites');
  for (const r of runs) assert.match(r, /'runuser'/, `rpi-connect must go through runuser, not root: ${r}`);
  // The user's own systemctl, for the sign-in unit, goes the same way.
  assert.match(helper, /const userctl = \(o, user, args\) => o\.exec\('runuser', \[\.\.\.userEnv\(user\), 'systemctl', '--user'/);
  // And it drops to a real login. The service and kiosk accounts both have
  // /usr/sbin/nologin, so neither can hold a user session at all — which is why
  // the user comes from people(), the uid >= 1000 list, and not from a constant.
  assert.match(helper, /function supportUser\(o\) {[\s\S]*?people\(o\)/, 'the user comes from the login list');
  assert.match(helper, /loginctl', \['enable-linger'/, 'a user service with nobody logged in needs linger');
});

test('support access: the image ships Connect off, and the installer never switches it on', () => {
  // A club card must never arrive with a remote-access client already running.
  // The image build asserts the state rather than setting it, so that a change
  // in Raspberry Pi OS Lite fails the build instead of shipping quietly.
  const img = code('image/build.sh');
  assert.match(img, /var\/lib\/systemd\/linger/, 'a lingering user would start rpi-connect with nobody logged in');
  assert.match(img, /rpi-connect/, 'the build must check the Connect state of a fresh card');
  assert.ok(/die "the image has Raspberry Pi Connect state baked in/.test(img),
    'signed-in credentials on the image would ship one account to every club');
  // Nothing anywhere may sign in or switch Connect on at build or install time.
  for (const f of ['image/build.sh', 'deploy/install.sh']) {
    assert.ok(!/rpi-connect\s+(on|signin)/.test(code(f)), `${f} must not switch support access on`);
    assert.ok(!/enable-linger/.test(code(f)), `${f} must not enable linger — only a club turning support access on does that`);
  }
});

test('HTTPS: every card makes its own key — none is built into the image', () => {
  // The certificate is made on first start, by the running dashboard. The image
  // build never starts it (start_now is a no-op under IMAGE_BUILD), so no key
  // is baked in — a shared private key on every club's card would be worse
  // than no HTTPS at all.
  assert.match(code('deploy/install.sh'), /start_now\(\)\s*{\s*\[\[ "\$IMAGE_BUILD" == 1 \]\] \|\| systemctl/);
  for (const f of ['image/build.sh', 'deploy/install.sh']) {
    assert.ok(!/openssl\s+req/.test(code(f)), `${f} must not generate a certificate at build time`);
  }
});

test('guest portal: its own user, one writable directory, and no sight of db.json', () => {
  const pairs = serviceDirectives(read('deploy/portal/pitchtribe-portal.service'));

  // This is the one process guests on an untrusted network can reach. In
  // DATA_DIR, writing a single file is by design a root account: the
  // remote-access helper acts on remote-access-request.json appearing and runs
  // useradd --groups sudo. So the portal must not be the dashboard's user, and
  // must not have the dashboard's writable path.
  assert.deepEqual(directive(pairs, 'User'), ['pitchtribe-portal'],
    'running the portal as "pitchtribe" makes any write flaw in it a sudo account');
  assert.deepEqual(directive(pairs, 'ReadWritePaths'), ['/var/lib/pitchtribe/portal'],
    'the portal must not be able to write remote-access-request.json or backup-request.json');
  assert.deepEqual(directive(pairs, 'ReadOnlyPaths'), ['/var/lib/pitchtribe']);

  // It reads its settings from its own directory, never from db.json, which
  // holds the password hash, the session signing secret and every API key.
  const portal = read('app/lib/portal.js');
  assert.ok(!/db\.json/.test(portal.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')),
    'the portal process must not open db.json');
  assert.match(portal, /path\.join\(portalDir, 'settings\.json'\)/);
  assert.match(read('app/lib/app.js'), /writePortalSettings\(dataDir/,
    'the dashboard publishes what the sign-in page needs');

  // The sandbox, matched to the dashboard's. nft talks netlink; without
  // AF_NETLINK a guest accepting the terms never comes online.
  for (const key of ['NoNewPrivileges', 'ProtectSystem', 'PrivateDevices', 'ProtectKernelTunables',
    'ProtectKernelLogs', 'ProtectClock', 'ProtectHostname', 'ProtectProc', 'RestrictNamespaces',
    'RestrictRealtime', 'RemoveIPC', 'KeyringMode', 'SystemCallFilter', 'SystemCallArchitectures', 'UMask']) {
    assert.equal(directive(pairs, key).length, 1, `${key} is missing from the most exposed service`);
  }
  assert.deepEqual(directive(pairs, 'AmbientCapabilities'), ['CAP_NET_ADMIN'],
    'without CAP_NET_ADMIN the portal cannot let a guest online at all');
  assert.match(directive(pairs, 'RestrictAddressFamilies')[0], /AF_NETLINK/);
  // Deliberately absent: /proc/net/arp is how a guest's device is recognised.
  assert.deepEqual(directive(pairs, 'ProcSubset'), []);

  // The installer makes the user and the directory, and moves an existing
  // club's guest list across rather than appearing to lose it.
  const install = code('deploy/install.sh');
  assert.match(install, /PORTAL_USER=pitchtribe-portal/);
  assert.match(install, /useradd --system[\s\S]{0,120}"\$PORTAL_USER"/);
  assert.match(install, /install -d -o "\$PORTAL_USER" -g "\$SVC_USER" -m 2770 "\$DATA_DIR\/portal"/);
  assert.match(install, /mv "\$DATA_DIR\/\$f" "\$DATA_DIR\/portal\/\$f"/);
});


test("pitft28 fbcp service: Before= kiosk, and confined to framebuffer access only", () => {
  const pairs = serviceDirectives(read("deploy/fbcp/pitchtribe-fbcp.service"));
  // fbcp must start before the kiosk: cage renders to the DRM device (HDMI at
  // 320x240), and fbcp copies those pixels to the SPI display. Without fbcp
  // already running the TFT stays black until the kiosk restarts.
  // Before= is in [Unit], not [Service]; check the raw unit text directly.
  assert.match(read("deploy/fbcp/pitchtribe-fbcp.service"), /^Before=.*pitchtribe-kiosk\.service/m,
    "fbcp must start before the kiosk or the display is blank until a restart");
  // fbcp reads fb0 and writes fb1; it needs neither network, home dirs, nor user
  // namespace access, so the sandbox should be as tight as it can be.
  assert.deepEqual(directive(pairs, "NoNewPrivileges"), ["true"]);
  assert.deepEqual(directive(pairs, "ProtectSystem"), ["strict"]);
  assert.deepEqual(directive(pairs, "ProtectHome"), ["true"]);
  assert.deepEqual(directive(pairs, "PrivateTmp"), ["true"]);
});

test('the backup key stays root’s, and the recovery code stays 0600', () => {
  // Encryption is worth nothing if a `chown -R` from an older restore, or a
  // volunteer following half a forum post, leaves the key readable by the
  // network-facing dashboard. The installer re-asserts both on every run.
  const install = read('deploy/install.sh');
  assert.match(install, /chown root:root "\$DATA_DIR\/backup-key"/);
  assert.match(install, /chmod 0600 "\$DATA_DIR\/backup-key"/);
  assert.match(install, /chown "\$SVC_USER:\$SVC_USER" "\$DATA_DIR\/backup-recovery\.json"/);
  assert.match(install, /chmod 0600 "\$DATA_DIR\/backup-recovery\.json"/);

  // And neither file is in the set that gets copied to a stick or into the
  // downloaded .tar.gz. A key carried inside what it protects is not a key.
  const { DATA_FILES } = require('../lib/backup');
  const enc = require('../lib/backup-crypto');
  assert.ok(!DATA_FILES.includes(enc.KEY_FILE) && !DATA_FILES.includes(enc.RECOVERY_FILE), DATA_FILES.join(' '));
});
