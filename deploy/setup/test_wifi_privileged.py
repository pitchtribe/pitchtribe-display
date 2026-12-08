#!/usr/bin/env python3
"""Tests for the on-screen picker preempting the AP setup window (PIT-388).

Run with: python3 -m unittest deploy/setup/test_wifi_privileged.py
      or: python3 deploy/setup/test_wifi_privileged.py
"""
import fcntl
import importlib.util
import subprocess
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

MODULE_PATH = Path(__file__).resolve().with_name('wifi-privileged.py')


def load_module():
    spec = importlib.util.spec_from_file_location('wifi_privileged_under_test', MODULE_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ConnectPreemptionTest(unittest.TestCase):
    """When the AP setup window holds the radio lock, the on-screen connect
    action must stop the window service and acquire the lock blockingly,
    rather than returning 'radio busy' immediately."""

    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    VALID_REQUEST = {'action': 'connect', 'ssid': 'TestWifi', 'password': 'password123'}

    def _make_lock_context(self):
        """Return (radio_lock_mock, fd_mock) with the context-manager wired up."""
        fd_mock = MagicMock()
        file_mock = MagicMock()
        file_mock.__enter__ = MagicMock(return_value=fd_mock)
        file_mock.__exit__ = MagicMock(return_value=False)
        radio_lock_mock = MagicMock()
        radio_lock_mock.open.return_value = file_mock
        return radio_lock_mock, fd_mock

    def test_returns_busy_when_lock_held_without_setup_active(self):
        """Lock held by something other than the AP window → immediate 'radio busy'."""
        module = self.module
        radio_lock, _ = self._make_lock_context()
        setup_active = MagicMock()
        setup_active.exists.return_value = False

        def flock_raises_nb(fd, op):
            if op == fcntl.LOCK_EX | fcntl.LOCK_NB:
                raise BlockingIOError()

        with patch.object(module, 'RADIO_LOCK', radio_lock), \
             patch.object(module, 'SETUP_ACTIVE', setup_active), \
             patch.object(module.fcntl, 'flock', side_effect=flock_raises_nb), \
             patch.object(module.subprocess, 'run', return_value=MagicMock(returncode=1)):
            result = module.dispatch(self.VALID_REQUEST)

        self.assertEqual(result.get('status'), 409)
        self.assertIn('busy', result.get('error', '').lower())

    def test_stops_service_during_online_wait(self):
        """Lock held by setup-network during the online() wait (before ACTIVE is written)
        → service is stopped and lock acquired, not 'radio busy'."""
        module = self.module
        radio_lock, _ = self._make_lock_context()
        flock_calls = []
        systemctl_calls = []
        setup_active = MagicMock()
        setup_active.exists.return_value = False  # ACTIVE not written yet

        def fake_flock(fd, op):
            flock_calls.append(op)
            if op == fcntl.LOCK_EX | fcntl.LOCK_NB:
                raise BlockingIOError()
            # Blocking LOCK_EX succeeds

        def fake_systemctl(*args, **kwargs):
            systemctl_calls.append(list(args))
            return MagicMock(returncode=0)

        def fake_subprocess_run(args, **kwargs):
            if 'is-active' in args:
                return MagicMock(returncode=0)  # setup-network IS running
            return MagicMock(returncode=1)      # hostapd inactive

        with patch.object(module, 'RADIO_LOCK', radio_lock), \
             patch.object(module, 'SETUP_ACTIVE', setup_active), \
             patch.object(module.fcntl, 'flock', side_effect=fake_flock), \
             patch.object(module, 'systemctl', side_effect=fake_systemctl), \
             patch.object(module.subprocess, 'run', side_effect=fake_subprocess_run), \
             patch.object(module, 'guest_enabled', return_value=False), \
             patch.object(module.os, 'open', side_effect=PermissionError()):
            result = module.dispatch(self.VALID_REQUEST)

        self.assertTrue(
            any('stop' in call_args and 'pitchtribe-setup-network.service' in call_args
                for call_args in systemctl_calls),
            f'Expected stop of pitchtribe-setup-network.service, got: {systemctl_calls}')
        self.assertGreaterEqual(len(flock_calls), 2,
                                'Must attempt non-blocking then blocking acquire')
        nb_idx = next(i for i, op in enumerate(flock_calls)
                      if op == fcntl.LOCK_EX | fcntl.LOCK_NB)
        ex_idx = next(i for i, op in enumerate(flock_calls) if op == fcntl.LOCK_EX)
        self.assertLess(nb_idx, ex_idx,
                        'Non-blocking attempt must precede blocking acquire')

    def test_returns_busy_when_stop_times_out(self):
        """systemctl stop times out → 'radio busy' (not a hang)."""
        module = self.module
        radio_lock, _ = self._make_lock_context()
        setup_active = MagicMock()
        setup_active.exists.return_value = True

        def flock_raises_nb(fd, op):
            if op == fcntl.LOCK_EX | fcntl.LOCK_NB:
                raise BlockingIOError()

        def systemctl_timeout(*args, **kwargs):
            raise subprocess.TimeoutExpired(cmd='systemctl', timeout=30)

        with patch.object(module, 'RADIO_LOCK', radio_lock), \
             patch.object(module, 'SETUP_ACTIVE', setup_active), \
             patch.object(module.fcntl, 'flock', side_effect=flock_raises_nb), \
             patch.object(module, 'systemctl', side_effect=systemctl_timeout):
            result = module.dispatch(self.VALID_REQUEST)

        self.assertEqual(result.get('status'), 409)
        self.assertIn('busy', result.get('error', '').lower())

    def test_stops_service_then_acquires_blocking_lock(self):
        """When the AP window is active, connect stops the service then blocks on the lock."""
        module = self.module
        radio_lock, _ = self._make_lock_context()
        flock_calls = []
        systemctl_calls = []
        setup_active = MagicMock()
        # First exists() call: AP window active; second (post-lock guard): gone.
        setup_active.exists.side_effect = [True, False]

        def fake_flock(fd, op):
            flock_calls.append(op)
            if op == fcntl.LOCK_EX | fcntl.LOCK_NB:
                raise BlockingIOError()
            # Blocking LOCK_EX succeeds

        def fake_systemctl(*args, **kwargs):
            systemctl_calls.append(list(args))
            return MagicMock(returncode=0)

        with patch.object(module, 'RADIO_LOCK', radio_lock), \
             patch.object(module, 'SETUP_ACTIVE', setup_active), \
             patch.object(module.fcntl, 'flock', side_effect=fake_flock), \
             patch.object(module, 'systemctl', side_effect=fake_systemctl), \
             patch.object(module, 'guest_enabled', return_value=False), \
             patch.object(module.subprocess, 'run', return_value=MagicMock(returncode=1)), \
             patch.object(module.os, 'open', side_effect=PermissionError()):
            result = module.dispatch(self.VALID_REQUEST)

        # Service was stopped
        self.assertTrue(
            any('stop' in call_args and 'pitchtribe-setup-network.service' in call_args
                for call_args in systemctl_calls),
            f'Expected stop of pitchtribe-setup-network.service, got: {systemctl_calls}')
        # Non-blocking attempt came first, then blocking acquire
        self.assertGreaterEqual(len(flock_calls), 2)
        nb_idx = next(i for i, op in enumerate(flock_calls)
                      if op == fcntl.LOCK_EX | fcntl.LOCK_NB)
        ex_idx = next(i for i, op in enumerate(flock_calls) if op == fcntl.LOCK_EX)
        self.assertLess(nb_idx, ex_idx,
                        'Non-blocking attempt must precede blocking acquire')


if __name__ == '__main__':
    unittest.main()
