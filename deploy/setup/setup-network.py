#!/usr/bin/env python3
"""Wi-Fi AP setup window on one NetworkManager-managed radio; invoke directly to open a setup window."""
import fcntl
from http.server import BaseHTTPRequestHandler, HTTPServer
import html
import importlib.util
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import select
import signal
import subprocess
import sys
import time
import urllib.parse
import uuid

RUNTIME = Path('/run/pitchtribe-setup')
ACTIVE = RUNTIME / 'active'
DISCLOSURE = RUNTIME / 'ap-disclosure.json'
LOCK = Path('/run/pitchtribe-radio.lock')
NM_DIR = Path('/etc/NetworkManager/system-connections')
# AP_FILE must be in NM_DIR — the same directory station profiles use and the
# one NM is guaranteed to watch on every Raspberry Pi OS version.
# /run/NetworkManager/system-connections is in NM's compiled-in default but
# Raspberry Pi OS may override the keyfile path, causing nmcli connection load
# to silently reject files there. Using NM_DIR is the only guarantee.
# The per-device AP key is already on the SD card in
# /var/lib/pitchtribe-setup/identity.json; a temporary copy in NM_DIR during
# the 5-minute window adds no new persistent exposure. nmcli connection delete
# (and the explicit unlink below) remove it on cleanup.
AP_FILE = NM_DIR / 'pitchtribe-setup-ap.nmconnection'
GUEST = Path('/var/lib/pitchtribe/portal-network.json')
ADDR = '10.77.0.1'
DEVICE = 'wlan0'
WINDOW = 300
ONLINE_WAIT = 45  # Seconds to wait for a lease before opening the setup AP.
# brcmfmac on RPi5 (and newer kernels) refuses AP mode without a country code.
# Must match PORTAL_COUNTRY in portal-apply.sh.
WIFI_COUNTRY = 'GB'
ONLINE_STATES = ('full', 'limited')


def nm(*args, timeout=25):
    return subprocess.run(('nmcli', *args), check=True, capture_output=True,
                          text=True, timeout=timeout).stdout


def file_atomic(path, content):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = path.with_name('.' + path.name + '-' + uuid.uuid4().hex)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as out:
            out.write(content)
            out.flush()
            os.fsync(out.fileno())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def identity():
    spec = importlib.util.spec_from_file_location('identity', '/usr/local/lib/pitchtribe/setup-identity.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.checked()


def guest_enabled():
    if not GUEST.exists():
        return False
    # A malformed guest configuration is a conflict, never permission to start.
    return json.loads(GUEST.read_text()).get('enabled') is not False


def keyfile(profile_id, profile_uuid, ssid, key, ap):
    # NM keyfile values must not contain delimiters or control characters.
    if not re.fullmatch(r'[\x20-\x7e]{1,32}', ssid) or any(c in ssid for c in '=;\\'):
        raise ValueError('invalid SSID')
    if not 8 <= len(key) <= 63 or any(ord(c) < 32 or ord(c) > 126 or c in '\n\r' for c in key):
        raise ValueError('invalid WPA passphrase')
    lines = ['[connection]', f'id={profile_id}', f'uuid={profile_uuid}',
             'type=wifi', f'interface-name={DEVICE}',
             'autoconnect=false' if ap else 'autoconnect=true',
             '' if ap else 'autoconnect-priority=100', '',
             '[wifi]', f'ssid={ssid}', f'mode={"ap" if ap else "infrastructure"}',
             'band=bg' if ap else '', 'channel=6' if ap else '',
             f'country-code={WIFI_COUNTRY}' if ap else '', '', '[wifi-security]', 'key-mgmt=wpa-psk',
             f'psk={key}', '', '[ipv4]', 'method=shared' if ap else 'method=auto',
             f'address1={ADDR}/24' if ap else '', '', '[ipv6]', 'method=disabled' if ap else 'method=auto', '']
    return '\n'.join(lines) + '\n'


def _ensure_runtime():
    """Create RUNTIME dir and make it traversable by the kiosk group."""
    RUNTIME.mkdir(mode=0o700, exist_ok=True)
    _make_runtime_kiosk_traversable()


def _make_runtime_kiosk_traversable():
    """Allow any process to traverse RUNTIME (world-executable).

    The AP key inside is already on-screen and on the SD card, so world-traversal
    adds no meaningful new exposure for the 5-minute setup window.
    """
    try:
        import grp
        gid = grp.getgrnam('pitchtribe-wifi').gr_gid
        os.lchown(RUNTIME, 0, gid)
    except (KeyError, OSError):
        pass
    try:
        os.chmod(RUNTIME, 0o711)
    except OSError:
        pass


def _write_disclosure(ssid, key, deadline):
    """Write world-readable credential file for the on-screen disclosure channel.

    Mode 0o644 (world-readable): the AP key is a 5-minute temporary credential
    already displayed on the TV and stored on the SD card in identity.json.
    World-readable avoids a group-membership dependency that has consistently
    prevented wifi-startup.py from reading the file on bench hardware.
    """
    gid = -1
    try:
        import grp
        gid = grp.getgrnam('pitchtribe-wifi').gr_gid
    except (ImportError, KeyError):
        pass  # Best-effort ownership; mode 0o644 ensures readability regardless
    content = json.dumps({'ssid': ssid, 'key': key, 'deadline': deadline}, separators=(',', ':'))
    tmp = DISCLOSURE.with_name('.' + DISCLOSURE.name + '-' + uuid.uuid4().hex)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644)
    try:
        # os.open() mode is masked by the process umask (0077 in the systemd
        # unit), so explicitly fchmod to override it.  os.fchmod is not
        # affected by umask.
        os.fchmod(fd, 0o644)
        if gid >= 0:
            os.fchown(fd, 0, gid)
        with os.fdopen(fd, 'w', encoding='utf-8') as out:
            out.write(content)
            out.flush()
            os.fsync(out.fileno())
        os.replace(tmp, DISCLOSURE)
    finally:
        tmp.unlink(missing_ok=True)


def station_ready(profile_uuid):
    try:
        active = profile_uuid in nm('-g', 'UUID', 'connection', 'show', '--active')
        addr = nm('-g', 'IP4.ADDRESS', 'device', 'show', DEVICE).strip()
        return active and bool(addr)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return False


def _addressed(line):
    try:
        addr = ipaddress.ip_interface(line.strip()).ip
    except ValueError:
        return False
    return not (addr.is_loopback or addr.is_link_local or addr.is_unspecified)


def online():
    # True when the device is already on a network and the setup AP must not
    # open. 'limited' counts as online because NM only reports it once a device
    # holds an address and a default route (just no internet reachability), and
    # a box already on a club LAN must not steal its own radio for setup. The
    # CONNECTIVITY signal also covers a Pi commissioned over Ethernet, which
    # never has a wlan0 address. The wait is bounded so a genuinely offline
    # card still reaches the setup window roughly ONLINE_WAIT seconds later
    # (worst case: ONLINE_WAIT plus up to 3 nmcli calls at timeout=25 each,
    # so ~120 s total).
    deadline = time.monotonic() + ONLINE_WAIT
    while True:
        try:
            if nm('-g', 'CONNECTIVITY', 'general').strip().lower() in ONLINE_STATES:
                return True
            if nm('-g', 'IP4.ADDRESS', 'device', 'show', DEVICE).strip():
                return True
            # CONNECTIVITY is only meaningful when NM's connectivity checking is
            # enabled and its check URI is reachable, and this image configures
            # neither; a venue firewall is enough to report 'none' on an online
            # box. So also ask every NM device for an address, which catches
            # eth0 without depending on the check. Loopback is skipped because
            # NM lists lo (127.0.0.1/8) among its devices, and link-local
            # because a device holding only an IPv4LL address is not online by
            # any definition we care about and still needs the setup window:
            # eth0 cabled to a switch with no DHCP server must not suppress the
            # AP forever and leave the box with no radio path in.
            if any(_addressed(x)
                   for x in nm('-g', 'IP4.ADDRESS', 'device', 'show').splitlines()):
                return True
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            pass  # No answer yet; NM may still be settling. Keep polling.
        if time.monotonic() >= deadline:
            return False
        time.sleep(1)


class Server(HTTPServer):
    allow_reuse_address = False

    def __init__(self, controller):
        super().__init__((ADDR, 8088), Handler)
        self.controller = controller
        self.timeout = 1


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def allowed(self):
        try:
            return (ipaddress.ip_address(self.client_address[0]) in ipaddress.ip_network('10.77.0.0/24')
                    and self.headers.get('Host') == f'{ADDR}:8088'
                    and time.monotonic() < self.server.controller.deadline)
        except ValueError:
            return False

    def send_page(self, code, body):
        data = body.encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'")
        self.end_headers()
        self.wfile.write(data)
        self.wfile.flush()

    def do_GET(self):
        if not self.allowed() or self.path != '/':
            return self.send_page(404, 'Unavailable')
        controller = self.server.controller
        names = controller.nearby
        choices = ''.join(f'<option value="{html.escape(x, quote=True)}">' for x in names)
        self.send_page(200, '<!doctype html><meta name="viewport" content="width=device-width">'
                       '<title>PitchTribe Wi-Fi setup</title><h1>Connect to club Wi-Fi</h1>'
                       '<p>Choose a nearby network or type its name. This setup window lasts five minutes.</p>'
                       '<form method="post" action="/connect" autocomplete="off">'
                       f'<input type="hidden" name="nonce" value="{controller.nonce}">'
                       f'<label>Wi-Fi name <input name="ssid" list="nearby" required maxlength="32"></label><datalist id="nearby">{choices}</datalist>'
                       '<label>Password <input name="password" type="password" required minlength="8" maxlength="63"></label>'
                       '<button type="submit">Connect</button></form>'
                       '<p>If connection fails, reopen Wi-Fi setup and try again.</p>')

    def do_POST(self):
        # Allow Origin: null — iOS/Android captive portal browsers send 'null'
        # when the page was opened via the "Sign in to network" prompt. The
        # nonce provides the actual CSRF protection; Origin is defence-in-depth
        # but must not block legitimate captive-portal submissions.
        origin = self.headers.get('Origin')
        origin_ok = origin in (None, 'null', f'http://{ADDR}:8088')
        if not self.allowed() or self.path != '/connect' or not origin_ok:
            print(f'setup-network: POST rejected: allowed={self.allowed()} '
                  f'path={self.path!r} origin={origin!r}', file=sys.stderr)
            return self.send_page(404, 'Unavailable')
        content_type = self.headers.get('Content-Type', '').split(';')[0].strip()
        if content_type != 'application/x-www-form-urlencoded':
            print(f'setup-network: POST rejected: content-type={self.headers.get("Content-Type")!r}',
                  file=sys.stderr)
            return self.send_page(415, 'Unsupported form')
        try:
            size = int(self.headers.get('Content-Length', '-1'))
            if not 0 < size <= 512:
                raise ValueError()
            fields = urllib.parse.parse_qs(self.rfile.read(size).decode('utf-8'), strict_parsing=True)
            if set(fields) != {'nonce', 'ssid', 'password'} or any(len(v) != 1 for v in fields.values()):
                raise ValueError()
            controller = self.server.controller
            if not secrets.compare_digest(fields['nonce'][0], controller.nonce):
                raise ValueError()
            profile = keyfile('PitchTribe Club Wi-Fi', str(uuid.uuid4()), fields['ssid'][0], fields['password'][0], False)
        except (ValueError, UnicodeError, KeyError):
            return self.send_page(400, 'Invalid form. Reopen setup and try again.')
        controller.nonce = ''  # Single use, including failed association.
        self.send_page(200, 'Connecting. Your phone will disconnect from setup Wi-Fi. If the Pi does not join, reopen Wi-Fi setup and try again.')
        controller.pending = profile


def run_window(data):
    if guest_enabled() or subprocess.run(('systemctl', 'is-active', '--quiet', 'hostapd.service')).returncode == 0:
        return
    if 'unmanaged' in nm('-g', 'GENERAL.STATE', 'device', 'show', DEVICE).lower():
        return
    # Set the regulatory domain BEFORE turning the radio on.  On RPi5 the
    # brcmfmac firmware reads the kernel country code at the moment the driver
    # initialises (nmcli radio wifi on); a later iw reg set has no effect on
    # the already-running firmware.  The more reliable fix is to set
    # cfg80211.ieee80211_regdom=GB in the kernel cmdline (install.sh) so the
    # domain is GB before brcmfmac loads at boot.  This call is belt-and-
    # suspenders and also surfaces any unexpected failure in the journal.
    try:
        reg_result = subprocess.run(('iw', 'reg', 'set', WIFI_COUNTRY), check=False,
                                    capture_output=True, text=True, timeout=5)
        if reg_result.returncode != 0:
            print(f'setup-network: iw reg set {WIFI_COUNTRY} returned {reg_result.returncode}: '
                  f'{reg_result.stderr.strip()!r}', file=sys.stderr)
    except FileNotFoundError:
        print('setup-network: iw not found — country must be set via cmdline', file=sys.stderr)
    except (OSError, subprocess.TimeoutExpired) as e:
        print(f'setup-network: iw reg set {WIFI_COUNTRY} error: {e}', file=sys.stderr)
    # Log actual regulatory domain so bench failures are diagnosable from journal.
    try:
        reg_get = subprocess.run(('iw', 'reg', 'get'), capture_output=True, text=True, timeout=5)
        country_line = next((ln.strip() for ln in reg_get.stdout.splitlines()
                             if ln.strip().lower().startswith('country')), 'unknown')
        print(f'setup-network: regulatory domain: {country_line!r}', file=sys.stderr)
    except (FileNotFoundError, OSError, subprocess.TimeoutExpired):
        pass
    # Ensure the radio is on so the online() check reflects Wi-Fi state and
    # the scan below sees results.  Best-effort: hardware block fails closed.
    try:
        nm('radio', 'wifi', 'on')
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        pass
    _ensure_runtime()
    # Write ACTIVE before online() so wifi-privileged.py can preempt this
    # service via systemctl stop during the connectivity wait, not only after
    # the AP is up.
    file_atomic(ACTIVE, 'active\n')
    if online():
        ACTIVE.unlink(missing_ok=True)
        return
    previous_uuid = nm('-g', 'GENERAL.CON-UUID', 'device', 'show', DEVICE).strip()
    try:
        scan = nm('-t', '-f', 'SSID', 'device', 'wifi', 'list', 'ifname', DEVICE, timeout=12)
        nearby = sorted({x.replace('\\:', ':') for x in scan.splitlines() if x and len(x) <= 32})[:40]
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        nearby = []
    ap_uuid = str(uuid.uuid4())
    ap_file = AP_FILE
    controller = type('Controller', (), {})()
    controller.nonce = secrets.token_urlsafe(32)
    controller.deadline = time.monotonic() + WINDOW
    controller.pending = None
    controller.nearby = nearby
    connected = False
    file_atomic(ap_file, keyfile('PitchTribe Temporary Setup', ap_uuid, data['ssid'], data['key'], True))
    _write_disclosure(data['ssid'], data['key'], int(time.time()) + WINDOW)
    if DISCLOSURE.exists():
        print(f'setup-network: disclosure written — ssid={data["ssid"]!r}', file=sys.stderr)
    else:
        print('setup-network: disclosure not written (group absent or write failed)', file=sys.stderr)
    server = None
    serial = None
    try:
        nm('connection', 'load', str(ap_file))
        try:
            nm('connection', 'up', 'uuid', ap_uuid, 'ifname', DEVICE, timeout=35)
        except subprocess.CalledProcessError as e:
            print(f'setup-network: AP activate failed ({WIFI_COUNTRY}): {e.stderr.strip()!r}',
                  file=sys.stderr)
            raise
        except subprocess.TimeoutExpired:
            print('setup-network: AP activate timed out after 35 s', file=sys.stderr)
            raise
        # Start UART disclosure as best-effort second channel; AP comes up regardless
        ready_r = -1
        try:
            ready_r, ready_w = os.pipe2(os.O_CLOEXEC)
            try:
                serial = subprocess.Popen(('/usr/local/lib/pitchtribe/setup-serial.py',),
                                          stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                          stderr=subprocess.DEVNULL, pass_fds=(ready_w,),
                                          env={**os.environ, 'PITCHTRIBE_READY_FD': str(ready_w)})
            finally:
                os.close(ready_w)
            select.select((ready_r,), (), (), 5)
        except OSError:
            pass
        finally:
            if ready_r >= 0:
                try:
                    os.close(ready_r)
                except OSError:
                    pass
        # Retry binding to 10.77.0.1 for up to 5 s: NM may finish configuring
        # the AP interface a moment after reporting connection up.
        for _bind_attempt in range(10):
            try:
                server = Server(controller)
                break
            except OSError as _e:
                if _bind_attempt == 9:
                    print(f'setup-network: AP HTTP bind failed after retries: {_e}', file=sys.stderr)
                    raise
                time.sleep(0.5)
        while time.monotonic() < controller.deadline and controller.pending is None:
            server.handle_request()
        if controller.pending is not None:
            server.server_close()
            server = None
            station_uuid = re.search(r'^uuid=(.+)$', controller.pending, re.M).group(1)
            profile_file = NM_DIR / ('pitchtribe-club-' + station_uuid + '.nmconnection')
            try:
                # Explicitly tear down the AP before switching to station mode.
                # brcmfmac on RPi5 sometimes fails to auto-switch when NM
                # implicitly deactivates the AP; an explicit down first lets the
                # driver exit AP mode cleanly before the station connect starts.
                try:
                    nm('connection', 'down', 'uuid', ap_uuid)
                    print('setup-network: AP down before station connect', file=sys.stderr)
                except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as _e:
                    print(f'setup-network: AP down warning: {_e}', file=sys.stderr)
                # Poll until wlan0 leaves AP mode before attempting station
                # connect. brcmfmac on RPi5 can take several seconds to exit AP
                # mode; active polling is more reliable than a fixed sleep.
                for _wait in range(10):
                    try:
                        state = nm('-g', 'GENERAL.STATE', 'device', 'show', DEVICE).strip().lower()
                        if any(s in state for s in ('disconnected', 'unavailable', 'unmanaged')):
                            print(f'setup-network: wlan0 left AP mode (state={state!r})', file=sys.stderr)
                            break
                    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
                        pass
                    time.sleep(1)
                else:
                    print('setup-network: wlan0 still active after 10 s — continuing', file=sys.stderr)
                time.sleep(1)
                file_atomic(profile_file, controller.pending)
                nm('connection', 'load', str(profile_file))
                try:
                    nm('connection', 'up', 'uuid', station_uuid, 'ifname', DEVICE, timeout=60)
                except subprocess.CalledProcessError as _e:
                    print(f'setup-network: station connect failed: {_e.stderr.strip()!r}',
                          file=sys.stderr)
                    raise
                except subprocess.TimeoutExpired:
                    print('setup-network: station connect timed out after 60 s', file=sys.stderr)
                    raise
                for _ in range(40):
                    if station_ready(station_uuid):
                        break
                    time.sleep(1)
                else:
                    print('setup-network: station connect: IP not assigned after 40 s', file=sys.stderr)
                    raise RuntimeError('station did not acquire address')
                connected = True
                print('setup-network: station connected', file=sys.stderr)
                # An existing valid profile is retained until the new one succeeds.
            except Exception:
                if profile_file.exists():
                    subprocess.run(('nmcli', 'connection', 'delete', 'uuid', station_uuid), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                profile_file.unlink(missing_ok=True)
                raise
    finally:
        if server:
            server.server_close()
        subprocess.run(('nmcli', 'connection', 'down', 'uuid', ap_uuid), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(('nmcli', 'connection', 'delete', 'uuid', ap_uuid), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        ap_file.unlink(missing_ok=True)
        ACTIVE.unlink(missing_ok=True)
        print('setup-network: disclosure removed', file=sys.stderr)
        DISCLOSURE.unlink(missing_ok=True)
        if serial and serial.poll() is None:
            serial.terminate()
            try:
                serial.wait(timeout=3)
            except subprocess.TimeoutExpired:
                serial.kill()
                serial.wait()
        subprocess.run(('dtoverlay', '-r', 'uart0'), stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL)
        if not connected and previous_uuid and previous_uuid != ap_uuid:
            subprocess.run(('nmcli', 'connection', 'up', 'uuid', previous_uuid, 'ifname', DEVICE),
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=35)


def main():
    if os.geteuid() != 0:
        raise RuntimeError('root required')
    if len(sys.argv) == 2 and sys.argv[1] == 'cleanup':
        cleanup_stale()
        return
    if len(sys.argv) != 1:
        raise RuntimeError('invalid setup command')
    data = identity()
    def stop(_number, _frame):
        raise SystemExit(0)
    signal.signal(signal.SIGTERM, stop)
    # Hold the same radio lock cleanup_stale() blocks on, so a stop/restart
    # mid-window can't race this process's own nmcli teardown in run_window's
    # finally block (see pitchtribe-setup-network.service TimeoutStopSec).
    with LOCK.open('a+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        run_window(data)


def cleanup_stale():
    # systemd invokes this on restart and stop, including after a forced kill.
    # Cleanup changes the same wlan0/NetworkManager state as the setup window
    # and guest portal. Serialize every caller, including systemd's pre/post
    # hooks, with the shared radio lock.
    with LOCK.open('a+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for args in (('nmcli', 'connection', 'down', 'id', 'PitchTribe Temporary Setup'),
                     ('nmcli', 'connection', 'delete', 'id', 'PitchTribe Temporary Setup'),
                     ('dtoverlay', '-r', 'uart0')):
            subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        AP_FILE.unlink(missing_ok=True)
        (RUNTIME / 'setup.nmconnection').unlink(missing_ok=True)  # Pre-PIT-396 location.
        ACTIVE.unlink(missing_ok=True)
        DISCLOSURE.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
