#!/usr/bin/env python3
"""Smoke/regression tests for setup-network.py.

Run with: python3 -m unittest deploy/setup/test_setup_network.py
      or: python3 deploy/setup/test_setup_network.py

These tests prove the Wi-Fi AP setup window is importable and runnable in a
plain dev/CI sandbox, with no gpiozero, NetworkManager, or real Pi hardware
present. They deliberately do not exercise run_window()/Server/Handler,
which need NetworkManager and root; that's out of scope for this smoke test.
"""
import importlib.util
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

MODULE_PATH = Path(__file__).resolve().with_name('setup-network.py')


def load_module():
    assert 'gpiozero' not in sys.modules, 'gpiozero must not be imported for this test to be meaningful'
    spec = importlib.util.spec_from_file_location('setup_network_under_test', MODULE_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ImportWithoutGpioTest(unittest.TestCase):
    def test_module_imports_without_gpiozero_installed(self):
        # The core regression: this used to hard-depend on `from gpiozero
        # import Button`, which made the script impossible to even import
        # (let alone run) without GPIO hardware/library present. These Pis
        # have no GPIO wiring, so that dependency must be gone.
        self.assertNotIn('gpiozero', sys.modules)
        module = load_module()
        self.assertFalse(hasattr(module, 'Button'))
        self.assertNotIn('gpiozero', sys.modules)

    def test_main_has_no_button_loop(self):
        module = load_module()
        import inspect
        source = inspect.getsource(module.main)
        self.assertNotIn('Button', source)
        self.assertNotIn('wait_for_press', source)
        self.assertIn('run_window', source)


class KeyfileValidationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    def test_valid_station_profile(self):
        text = self.module.keyfile('id', 'uuid-1', 'MyClubWifi', 'longenoughpass', False)
        self.assertIn('ssid=MyClubWifi', text)
        self.assertIn('mode=infrastructure', text)
        self.assertIn('autoconnect=true', text)
        self.assertIn('psk=longenoughpass', text)

    def test_valid_ap_profile(self):
        text = self.module.keyfile('id', 'uuid-2', 'PitchTribe Temporary Setup', 'longenoughpass', True)
        self.assertIn('mode=ap', text)
        self.assertIn('autoconnect=false', text)
        self.assertIn('address1=10.77.0.1/24', text)
        self.assertIn('channel=6', text, 'AP profile must pin channel=6 for RPi5 firmware')
        country = self.module.WIFI_COUNTRY
        self.assertIn(f'country-code={country}', text,
                      'AP profile must set country-code for NM to enforce GB reg domain')
        station = self.module.keyfile('id', 'uuid-3', 'Club', 'longenoughpass', False)
        self.assertNotIn('channel=', station, 'Station profile must not carry channel= key')
        self.assertNotIn('country-code=', station, 'Station profile must not carry country-code=')

    def test_ssid_too_long_rejected(self):
        with self.assertRaises(ValueError):
            self.module.keyfile('id', 'uuid', 'x' * 33, 'longenoughpass', False)

    def test_ssid_with_delimiter_rejected(self):
        for bad in ('bad;ssid', 'bad=ssid', 'bad\\ssid'):
            with self.assertRaises(ValueError):
                self.module.keyfile('id', 'uuid', bad, 'longenoughpass', False)

    def test_ssid_empty_rejected(self):
        with self.assertRaises(ValueError):
            self.module.keyfile('id', 'uuid', '', 'longenoughpass', False)

    def test_passphrase_too_short_rejected(self):
        with self.assertRaises(ValueError):
            self.module.keyfile('id', 'uuid', 'ssid', 'short1', False)

    def test_passphrase_too_long_rejected(self):
        with self.assertRaises(ValueError):
            self.module.keyfile('id', 'uuid', 'ssid', 'x' * 64, False)

    def test_passphrase_with_control_char_rejected(self):
        with self.assertRaises(ValueError):
            self.module.keyfile('id', 'uuid', 'ssid', 'longenough\npass', False)

    def test_passphrase_boundary_lengths_accepted(self):
        self.module.keyfile('id', 'uuid', 'ssid', 'x' * 8, False)
        self.module.keyfile('id', 'uuid', 'ssid', 'x' * 63, False)


class StationReadyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    def _station_ready_with(self, active_output, addr_output):
        responses = {('-g', 'UUID', 'connection', 'show', '--active'): active_output,
                     ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE): addr_output}

        def fake_nm(*args, timeout=25):
            return responses[args]

        original = self.module.nm
        self.module.nm = fake_nm
        try:
            return self.module.station_ready('uuid-1')
        finally:
            self.module.nm = original

    def test_not_ready_without_ip_address(self):
        # Regression: nmcli still prints the IP4.ADDRESS field label with an
        # empty value before DHCP completes, so checking for the label's
        # presence (rather than its value) reported a station ready the
        # instant it associated, before it had actually acquired an address.
        self.assertFalse(self._station_ready_with('uuid-1\n', ''))

    def test_not_ready_when_profile_inactive(self):
        self.assertFalse(self._station_ready_with('uuid-2\n', '192.168.1.42/24'))

    def test_ready_once_active_and_addressed(self):
        self.assertTrue(self._station_ready_with('uuid-1\n', '192.168.1.42/24'))


class RunWindowStationGuardTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    DATA = {'ssid': 'Setup-SSID', 'key': 'password12'}

    def _run_window_with(self, nm_side, wait=3):
        """Drive run_window() past the guest/hostapd/unmanaged checks with a fake nmcli.

        ONLINE_WAIT and the clock are faked here too: every case below returns
        early, but a future case with a fully offline fake would otherwise spin
        on nm_side for the whole real 45-second budget.
        """
        clock = [0.0]

        with patch.object(self.module, 'guest_enabled', return_value=False), \
             patch.object(self.module.subprocess, 'run', return_value=MagicMock(returncode=1)), \
             patch.object(self.module, 'nm', side_effect=nm_side), \
             patch.object(self.module, 'ONLINE_WAIT', wait), \
             patch.object(self.module.time, 'monotonic', lambda: clock[0]), \
             patch.object(self.module.time, 'sleep', lambda seconds: clock.__setitem__(0, clock[0] + seconds)), \
             patch.object(self.module, '_ensure_runtime'), \
             patch.object(self.module, 'file_atomic') as mock_file_atomic:
            self.module.run_window(self.DATA)
        return mock_file_atomic

    def test_skips_when_station_is_addressed(self):
        """run_window returns without opening the setup AP when wlan0 already has an IP address."""
        def nm_side(*args, **kwargs):
            if args == ('radio', 'wifi', 'on'):
                return ''
            if args == ('-g', 'GENERAL.STATE', 'device', 'show', self.module.DEVICE):
                return 'connected'
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'none\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return '10.0.0.5/24\n'
            raise AssertionError(f'unexpected nm call: {args}')

        # ACTIVE sentinel is written before the online() check, AP profile is not.
        mock = self._run_window_with(nm_side)
        self.assertEqual(mock.call_count, 1,
                         'Only the ACTIVE sentinel should be written when already online')

    def test_skips_when_lease_arrives_late(self):
        # Regression: the guard read IP4.ADDRESS exactly once, so on a card with
        # Wi-Fi pre-seeded by Raspberry Pi Imager it saw an empty address before
        # DHCP landed and then opened the AP on the same radio, dropping the
        # association it was about to complete.
        polls = []

        def nm_side(*args, **kwargs):
            if args == ('radio', 'wifi', 'on'):
                return ''
            if args == ('-g', 'GENERAL.STATE', 'device', 'show', self.module.DEVICE):
                return 'connected'
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'none\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                polls.append(len(polls))
                return '' if len(polls) < 4 else '10.0.0.5/24\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show'):
                return '127.0.0.1/8\n\n'  # lo only: nothing else is addressed yet.
            raise AssertionError(f'unexpected nm call: {args}')

        # ACTIVE sentinel is written before the online() check, AP profile is not.
        mock = self._run_window_with(nm_side)
        self.assertEqual(mock.call_count, 1,
                         'Only the ACTIVE sentinel should be written when already online')
        self.assertGreater(len(polls), 1)

    def test_skips_when_online_over_ethernet(self):
        # Regression: a Pi commissioned over Ethernet has no wlan0 address, so a
        # wlan0-only guard opened the setup AP on every boot forever even though
        # the device was already on the LAN.
        def nm_side(*args, **kwargs):
            if args == ('radio', 'wifi', 'on'):
                return ''
            if args == ('-g', 'GENERAL.STATE', 'device', 'show', self.module.DEVICE):
                return 'disconnected'
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'full\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return ''
            raise AssertionError(f'unexpected nm call: {args}')

        # ACTIVE sentinel is written before the online() check, AP profile is not.
        mock = self._run_window_with(nm_side)
        self.assertEqual(mock.call_count, 1,
                         'Only the ACTIVE sentinel should be written when already online')


class ActiveSentinelTimingTest(unittest.TestCase):
    """ACTIVE must be written before online() returns so that wifi-privileged.py
    can preempt this service during the connectivity wait (not only after the AP
    is up). Regression test for PIT-396."""

    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    DATA = {'ssid': 'Setup-SSID', 'key': 'password12'}

    def test_active_written_before_online_check_completes(self):
        """file_atomic(ACTIVE, ...) is called before online() returns True."""
        active_written_at = []
        online_returned_at = []
        order = []

        original_file_atomic = self.module.file_atomic
        active_path = self.module.ACTIVE

        def tracking_file_atomic(path, content):
            if path == active_path:
                order.append('active_write')
            return MagicMock()

        def tracking_online():
            order.append('online_returned')
            return True

        clock = [0.0]
        with patch.object(self.module, 'guest_enabled', return_value=False), \
             patch.object(self.module.subprocess, 'run', return_value=MagicMock(returncode=1)), \
             patch.object(self.module, 'nm', return_value=''), \
             patch.object(self.module, '_ensure_runtime'), \
             patch.object(self.module, 'online', side_effect=tracking_online), \
             patch.object(self.module, 'file_atomic', side_effect=tracking_file_atomic):
            self.module.run_window(self.DATA)

        self.assertIn('active_write', order, 'ACTIVE must be written')
        self.assertIn('online_returned', order, 'online() must be called')
        active_idx = order.index('active_write')
        online_idx = order.index('online_returned')
        self.assertLess(active_idx, online_idx,
                        'ACTIVE must be written before online() returns')


class Rpi5RegDomainTest(unittest.TestCase):
    """run_window() must call 'iw reg set GB' BEFORE radio-on so brcmfmac firmware accepts AP mode.

    On RPi5 the firmware reads the kernel country code at driver initialisation
    time (nmcli radio wifi on).  Calling iw reg set after radio-on has no
    effect on the already-running firmware.
    """

    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    DATA = {'ssid': 'Setup-SSID', 'key': 'password12'}

    def _run_capture(self):
        """Run run_window() and return (subprocess_run_calls, nm_calls) order list."""
        call_order = []

        def fake_run(args, *a, **kw):
            t = tuple(args) if isinstance(args, (list, tuple)) else (args,)
            call_order.append(('run', t))
            return MagicMock(returncode=1)

        def nm_side(*args, **kwargs):
            call_order.append(('nm', args))
            if args == ('-g', 'GENERAL.STATE', 'device', 'show', self.module.DEVICE):
                return 'disconnected'
            return ''

        with patch.object(self.module, 'guest_enabled', return_value=False), \
             patch.object(self.module.subprocess, 'run', side_effect=fake_run), \
             patch.object(self.module, 'nm', side_effect=nm_side), \
             patch.object(self.module, 'ONLINE_WAIT', 0), \
             patch.object(self.module.time, 'monotonic', lambda: 0.0), \
             patch.object(self.module.time, 'sleep', lambda _s: None), \
             patch.object(self.module, '_ensure_runtime'), \
             patch.object(self.module, 'file_atomic'), \
             patch.object(self.module, '_write_disclosure'), \
             patch.object(self.module.subprocess, 'Popen', side_effect=OSError):
            try:
                self.module.run_window(self.DATA)
            except Exception:
                pass
        return call_order

    def test_iw_reg_set_called_on_ap_path(self):
        """subprocess.run(('iw', 'reg', 'set', WIFI_COUNTRY)) must be called during run_window()."""
        call_order = self._run_capture()
        run_calls = [t for kind, t in call_order if kind == 'run']
        expected = ('iw', 'reg', 'set', self.module.WIFI_COUNTRY)
        self.assertIn(expected, run_calls,
                      f"'iw reg set {self.module.WIFI_COUNTRY}' must be called; got: {run_calls!r}")

    def test_iw_reg_set_before_radio_on(self):
        """iw reg set must precede nmcli radio wifi on so brcmfmac firmware sees GB at init."""
        call_order = self._run_capture()
        reg_idx = next((i for i, (kind, t) in enumerate(call_order)
                        if kind == 'run' and t[:3] == ('iw', 'reg', 'set')), None)
        radio_idx = next((i for i, (kind, t) in enumerate(call_order)
                          if kind == 'nm' and t == ('radio', 'wifi', 'on')), None)
        self.assertIsNotNone(reg_idx, 'iw reg set must be called')
        self.assertIsNotNone(radio_idx, 'nmcli radio wifi on must be called')
        self.assertLess(reg_idx, radio_idx,
                        'iw reg set GB must be called BEFORE nmcli radio wifi on')


class OnlineTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    def _online_with(self, nm_side, wait=3):
        """Run online() on a virtual clock, so the bounded wait costs no real time."""
        clock = [0.0]

        with patch.object(self.module, 'ONLINE_WAIT', wait), \
             patch.object(self.module, 'nm', side_effect=nm_side), \
             patch.object(self.module.time, 'monotonic', lambda: clock[0]), \
             patch.object(self.module.time, 'sleep', lambda seconds: clock.__setitem__(0, clock[0] + seconds)):
            return self.module.online()

    def test_offline_card_exhausts_budget_and_returns_false(self):
        # The wait must stay bounded: a genuinely offline card has to reach the
        # setup window, not block on nmcli forever. NM lists lo among its
        # devices, and an eth0 cabled to a switch with no DHCP server may hold
        # only an IPv4LL address, so the all-devices read must count neither
        # 127.0.0.1 nor 169.254.x.y as online.
        def nm_side(*args, **kwargs):
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'none\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return ''
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show'):
                return '169.254.12.34/16\n127.0.0.1/8\n\n'
            raise AssertionError(f'unexpected nm call: {args}')

        self.assertFalse(self._online_with(nm_side))

    def test_online_via_ethernet_without_connectivity_check(self):
        # Regression: CONNECTIVITY only reports full/limited when NM's
        # connectivity checking is enabled and its check URI is reachable, and
        # this image configures neither. With the check reporting 'none' on an
        # online box, a wlan0-only fallback left the Ethernet-commissioned Pi
        # opening the setup AP on every boot forever.
        def nm_side(*args, **kwargs):
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'none\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return ''
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show'):
                return '192.168.1.42/24\n\n127.0.0.1/8\n'  # eth0, wlan0, lo
            raise AssertionError(f'unexpected nm call: {args}')

        self.assertTrue(self._online_with(nm_side))

    def test_limited_connectivity_counts_as_online(self):
        # NM reports 'limited' once a device holds an address and a default
        # route but has no internet; that box must not steal its own radio.
        def nm_side(*args, **kwargs):
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'LIMITED\n'
            raise AssertionError(f'unexpected nm call: {args}')

        self.assertTrue(self._online_with(nm_side))

    def test_nmcli_errors_do_not_abort_the_poll(self):
        attempts = []

        def nm_side(*args, **kwargs):
            attempts.append(args)
            if len(attempts) <= 2:
                raise self.module.subprocess.CalledProcessError(1, 'nmcli')
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'none\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return '10.0.0.5/24\n'
            raise AssertionError(f'unexpected nm call: {args}')

        self.assertTrue(self._online_with(nm_side))

    def test_nmcli_placeholder_does_not_count_as_online(self):
        def nm_side(*args, **kwargs):
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'none\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return ''
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show'):
                return '--\n--\n'
            raise AssertionError(f'unexpected nm call: {args}')
        self.assertFalse(self._online_with(nm_side))

    def test_nmcli_non_address_line_does_not_count_as_online(self):
        def nm_side(*args, **kwargs):
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'none\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return ''
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show'):
                return 'wlan0\neth0\n'
            raise AssertionError(f'unexpected nm call: {args}')
        self.assertFalse(self._online_with(nm_side))

    def test_ipv6_loopback_and_link_local_do_not_count_as_online(self):
        def nm_side(*args, **kwargs):
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'none\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return ''
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show'):
                return '::1/128\nfe80::1/64\n127.0.0.1/8\n169.254.1.2/16\n'
            raise AssertionError(f'unexpected nm call: {args}')
        self.assertFalse(self._online_with(nm_side))

    def test_global_ipv6_address_counts_as_online(self):
        def nm_side(*args, **kwargs):
            if args == ('-g', 'CONNECTIVITY', 'general'):
                return 'none\n'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return ''
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show'):
                return '2001:db8::1/64\n'
            raise AssertionError(f'unexpected nm call: {args}')
        self.assertTrue(self._online_with(nm_side))


class DisclosureChannelTest(unittest.TestCase):
    """run_window opens the AP using at least one disclosure channel.

    These tests verify the new multi-channel behaviour introduced in PIT-389:
    - On-screen disclosure (_write_disclosure) is sufficient; UART is best-effort.
    - The AP comes up even when the UART helper fails or is absent.
    - No credential reaches the journal (subprocess args or stdout/stderr).
    """

    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    def _nm_side_no_ip(self, nm_calls=None):
        """Return an nm side-effect that reports wlan0 as unaddressed."""
        def nm_side(*args, **kwargs):
            if nm_calls is not None:
                nm_calls.append(args)
            if args == ('-g', 'GENERAL.STATE', 'device', 'show', self.module.DEVICE):
                return 'connected'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return ''
            if args == ('-g', 'GENERAL.CON-UUID', 'device', 'show', self.module.DEVICE):
                return ''
            return ''
        return nm_side

    def _base_patches(self, nm_side, disc_side_effect=None):
        """Return context managers for the minimum set of patches to run run_window."""
        return [
            patch.object(self.module, 'guest_enabled', return_value=False),
            patch.object(self.module.subprocess, 'run', return_value=MagicMock(returncode=1)),
            patch.object(self.module, 'nm', side_effect=nm_side),
            patch.object(self.module, 'file_atomic'),
            patch.object(self.module, '_write_disclosure',
                         side_effect=disc_side_effect),
            patch.object(self.module, '_make_runtime_kiosk_traversable'),
            patch.object(self.module.subprocess, 'Popen', side_effect=OSError('no uart')),
            patch.object(self.module.RUNTIME, 'mkdir'),
        ]

    def test_ap_comes_up_with_onscreen_channel_only_uart_fails(self):
        """AP must start even when the UART helper raises OSError."""
        nm_calls = []
        nm_side = self._nm_side_no_ip(nm_calls)

        with patch.object(self.module, 'guest_enabled', return_value=False), \
             patch.object(self.module.subprocess, 'run', return_value=MagicMock(returncode=1)), \
             patch.object(self.module, 'nm', side_effect=nm_side), \
             patch.object(self.module, 'file_atomic'), \
             patch.object(self.module, '_write_disclosure') as mock_disc, \
             patch.object(self.module, '_ensure_runtime'), \
             patch.object(self.module.subprocess, 'Popen', side_effect=OSError('no uart')):
            try:
                self.module.run_window({'ssid': 'Setup-SSID', 'key': 'password12345678'})
            except Exception:
                pass

        mock_disc.assert_called_once()
        connection_up = any(a[0:2] == ('connection', 'up') for a in nm_calls)
        self.assertTrue(connection_up, 'run_window must issue nm connection up despite UART failure')

    def test_write_disclosure_called_with_correct_ssid_key(self):
        """_write_disclosure is called with the ssid and key from identity."""
        data = {'ssid': 'Setup-SSID', 'key': 'password12345678'}
        disc_args = []

        with patch.object(self.module, 'guest_enabled', return_value=False), \
             patch.object(self.module.subprocess, 'run', return_value=MagicMock(returncode=1)), \
             patch.object(self.module, 'nm', side_effect=self._nm_side_no_ip()), \
             patch.object(self.module, 'file_atomic'), \
             patch.object(self.module, '_ensure_runtime'), \
             patch.object(self.module.subprocess, 'Popen', side_effect=OSError), \
             patch.object(self.module, '_write_disclosure',
                          side_effect=lambda s, k, d: disc_args.append((s, k))):
            try:
                self.module.run_window(data)
            except Exception:
                pass

        self.assertEqual(len(disc_args), 1)
        self.assertEqual(disc_args[0], ('Setup-SSID', 'password12345678'))

    def test_no_credential_in_subprocess_args(self):
        """run_window must not pass the AP key as a command-line argument."""
        data = {'ssid': 'TestSSID', 'key': 'secret-wpa-key-123'}
        seen_args = []

        def capture_run(args, *a, **kw):
            seen_args.extend(args if isinstance(args, (list, tuple)) else [args])
            return MagicMock(returncode=1)

        with patch.object(self.module, 'guest_enabled', return_value=False), \
             patch.object(self.module.subprocess, 'run', side_effect=capture_run), \
             patch.object(self.module, 'nm', side_effect=self._nm_side_no_ip()), \
             patch.object(self.module, 'file_atomic'), \
             patch.object(self.module, '_ensure_runtime'), \
             patch.object(self.module, '_write_disclosure'), \
             patch.object(self.module.subprocess, 'Popen', side_effect=OSError):
            try:
                self.module.run_window(data)
            except Exception:
                pass

        for arg in seen_args:
            self.assertNotIn(data['key'], str(arg),
                             f"AP key must not appear in subprocess args: {arg!r}")

    def test_ap_profile_loaded_from_nm_keyfile_dir(self):
        """PIT-396: nmcli connection load ignores files outside NM's keyfile
        directories, so the AP profile must be written and loaded from one.
        /etc/NetworkManager/system-connections is the guaranteed-watched dir on
        all Raspberry Pi OS versions; /run/NetworkManager/system-connections is
        NM's compiled-in default but may be absent from the Pi OS keyfile path."""
        nm_calls = []
        written = []
        with patch.object(self.module, 'guest_enabled', return_value=False), \
             patch.object(self.module.subprocess, 'run', return_value=MagicMock(returncode=1)), \
             patch.object(self.module, 'nm', side_effect=self._nm_side_no_ip(nm_calls)), \
             patch.object(self.module, 'file_atomic', side_effect=lambda p, c: written.append(p)), \
             patch.object(self.module, '_ensure_runtime'), \
             patch.object(self.module, '_write_disclosure'), \
             patch.object(self.module.subprocess, 'Popen', side_effect=OSError):
            try:
                self.module.run_window({'ssid': 'Setup-SSID', 'key': 'password12345678'})
            except Exception:
                pass

        loads = [a[2] for a in nm_calls if a[0:2] == ('connection', 'load')]
        self.assertEqual(len(loads), 1)
        ap_path = Path(loads[0])
        self.assertIn(ap_path, written)
        self.assertIn(str(ap_path.parent), ('/etc/NetworkManager/system-connections',),
                      'AP profile must be in the guaranteed-watched NM keyfile directory')


class DisclosureFileModeTest(unittest.TestCase):
    """PIT-396: _write_disclosure must create the file world-readable (0o644)
    even when the process umask is 0o077, as set in the systemd unit."""

    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    def test_disclosure_mode_ignores_restrictive_umask(self):
        """DISCLOSURE must be 0o644 regardless of umask=0o077."""
        import os
        import stat
        import tempfile
        import time
        with tempfile.TemporaryDirectory() as tmpdir:
            orig_disclosure = self.module.DISCLOSURE
            self.module.DISCLOSURE = Path(tmpdir) / 'ap-disclosure.json'
            old_mask = os.umask(0o077)
            try:
                self.module._write_disclosure('PitchTribe-Setup-TEST', 'password12', int(time.time()) + 300)
                mode = stat.S_IMODE(os.stat(self.module.DISCLOSURE).st_mode)
                self.assertEqual(mode, 0o644,
                                 f'DISCLOSURE must be 0o644 but got 0o{mode:o}; '
                                 'pitchtribe-setup-network.service has UMask=0077 so os.open() mode '
                                 'must be overridden with os.fchmod()')
            finally:
                os.umask(old_mask)
                self.module.DISCLOSURE = orig_disclosure


class PostHandlerOriginTest(unittest.TestCase):
    """PIT-396: do_POST must accept Origin: null (iOS/Android captive portal browsers)
    and Content-Type with charset suffix (some mobile browsers append '; charset=UTF-8')."""

    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    def _make_handler(self, headers, body=b''):
        from io import BytesIO
        mod = self.module
        handler = mod.Handler.__new__(mod.Handler)
        handler.client_address = ('10.77.0.2', 55000)
        handler.server = type('S', (), {'controller': type('C', (), {
            'deadline': float('inf'), 'nonce': 'TEST_NONCE', 'pending': None,
        })()})()
        raw = (b'POST /connect HTTP/1.1\r\n' +
               b''.join(f'{k}: {v}\r\n'.encode() for k, v in headers.items()) +
               b'\r\n' + body)
        handler.rfile = BytesIO(raw)
        out = BytesIO()
        handler.wfile = out
        handler.path = '/connect'
        handler.headers = {k: v for k, v in headers.items()}
        # Minimal stubs so allowed() and do_POST() can run
        handler.send_response = lambda code, msg=None: None
        handler.send_header = lambda k, v: None
        handler.end_headers = lambda: None
        handler._responses = {}
        handler._status = None
        handler._body = None

        def send_page(code, body_str):
            handler._status = code
            handler._body = body_str
        handler.send_page = send_page
        return handler

    def _post_body(self, nonce='TEST_NONCE', ssid='TestSSID', password='password12'):
        import urllib.parse
        return urllib.parse.urlencode({'nonce': nonce, 'ssid': ssid, 'password': password}).encode()

    def test_null_origin_accepted_captive_portal(self):
        """Origin: null must pass the check — iOS/Android captive-portal browsers send this."""
        body = self._post_body()
        headers = {
            'Host': '10.77.0.1:8088',
            'Origin': 'null',
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': str(len(body)),
        }
        handler = self._make_handler(headers, body)
        handler.do_POST()
        self.assertNotEqual(handler._status, 404,
                            'Origin: null should not be rejected with 404 (captive portal browsers use this)')

    def test_content_type_with_charset_accepted(self):
        """Content-Type: application/x-www-form-urlencoded; charset=UTF-8 must be accepted."""
        body = self._post_body()
        headers = {
            'Host': '10.77.0.1:8088',
            'Origin': 'http://10.77.0.1:8088',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'Content-Length': str(len(body)),
        }
        handler = self._make_handler(headers, body)
        handler.do_POST()
        self.assertNotEqual(handler._status, 415,
                            'Content-Type with charset suffix should not be rejected with 415')

    def test_foreign_origin_rejected(self):
        """Origin from a different host must be rejected."""
        body = self._post_body()
        headers = {
            'Host': '10.77.0.1:8088',
            'Origin': 'http://evil.example.com',
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': str(len(body)),
        }
        handler = self._make_handler(headers, body)
        handler.do_POST()
        self.assertEqual(handler._status, 404,
                         'Foreign Origin must be rejected')


if __name__ == '__main__':
    unittest.main()
