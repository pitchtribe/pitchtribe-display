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

    def test_skips_when_station_is_addressed(self):
        """run_window returns without opening the setup AP when wlan0 already has an IP address."""
        data = {'ssid': 'Setup-SSID', 'key': 'password12'}

        def nm_side(*args, **kwargs):
            if args == ('-g', 'GENERAL.STATE', 'device', 'show', self.module.DEVICE):
                return 'connected'
            if args == ('-g', 'IP4.ADDRESS', 'device', 'show', self.module.DEVICE):
                return '10.0.0.5/24\n'
            raise AssertionError(f'unexpected nm call: {args}')

        with patch.object(self.module, 'guest_enabled', return_value=False), \
             patch.object(self.module.subprocess, 'run', return_value=MagicMock(returncode=1)), \
             patch.object(self.module, 'nm', side_effect=nm_side), \
             patch.object(self.module, 'file_atomic') as mock_file_atomic:
            self.module.run_window(data)

        mock_file_atomic.assert_not_called()


if __name__ == '__main__':
    unittest.main()
