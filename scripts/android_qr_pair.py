"""Pair an Android 11+ phone wirelessly via QR code (just like Android Studio)
using mDNS (_adb-tls-pairing._tcp & _adb-tls-connect._tcp) and adb.
"""

from __future__ import annotations

import glob
import os
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time

import qrcode
from zeroconf import ServiceBrowser, ServiceListener, Zeroconf


def find_adb() -> str | None:
    found = shutil.which("adb")
    if found:
        return found
    local_app = os.environ.get("LOCALAPPDATA", "")
    winget_adb = os.path.join(local_app, "Microsoft", "WinGet", "Links", "adb.exe")
    if os.path.isfile(winget_adb):
        return winget_adb
    for candidate in glob.glob(
        os.path.join(
            local_app,
            "Microsoft",
            "WinGet",
            "Packages",
            "Google.PlatformTools*",
            "platform-tools",
            "adb.exe",
        )
    ):
        if os.path.isfile(candidate):
            return candidate
    android_home = os.environ.get("ANDROID_HOME", "")
    sdk_adb = os.path.join(android_home, "platform-tools", "adb.exe")
    if os.path.isfile(sdk_adb):
        return sdk_adb
    return None


class AdbPairingListener(ServiceListener):
    def __init__(self, adb: str, service_name: str, password: str) -> None:
        self.adb = adb
        self.service_name = service_name
        self.password = password
        self.paired = threading.Event()
        self.connected = threading.Event()

    def update_service(self, zc: Zeroconf, type_: str, name: str) -> None:
        self.add_service(zc, type_, name)

    def remove_service(self, zc: Zeroconf, type_: str, name: str) -> None:
        return

    def add_service(self, zc: Zeroconf, type_: str, name: str) -> None:
        info = zc.get_service_info(type_, name)
        if not info or not info.addresses:
            return
        ip = socket.inet_ntoa(info.addresses[0])
        port = info.port

        if "_adb-tls-pairing." in type_ and not self.paired.is_set():
            if self.service_name in name:
                print(f"\nPhone scanned QR! Pairing with {ip}:{port} ...")
                res = subprocess.run(
                    [self.adb, "pair", f"{ip}:{port}", self.password],
                    capture_output=True,
                    text=True,
                )
                print(res.stdout.strip() or res.stderr.strip())
                if res.returncode == 0:
                    self.paired.set()

        if "_adb-tls-connect." in type_ and self.paired.is_set() and not self.connected.is_set():
            print(f"Connecting wirelessly to {ip}:{port} ...")
            res = subprocess.run(
                [self.adb, "connect", f"{ip}:{port}"],
                capture_output=True,
                text=True,
            )
            print(res.stdout.strip() or res.stderr.strip())
            if res.returncode == 0:
                self.connected.set()


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    adb = find_adb()
    if not adb:
        print("Error: adb.exe not found. Run: winget install Google.PlatformTools")
        return 1

    # If a device is already connected, skip QR pairing!
    existing = subprocess.run([adb, "devices"], capture_output=True, text=True).stdout
    if any(line.endswith("\tdevice") for line in existing.splitlines()):
        print("Android device already connected to ADB!")
        return 0

    service_name = f"studio-{secrets.token_hex(5)}"
    password = secrets.token_hex(6)
    qr_payload = f"WIFI:T:ADB;S:{service_name};P:{password};;"

    print("\n=== Pair Android Over Wi-Fi via QR Code ===")
    print("IMPORTANT: Do NOT use the regular Camera app!")
    print("On your phone, open: Settings -> Developer options -> Wireless debugging -> Pair device with QR code\n")
    qr = qrcode.QRCode(border=1)
    qr.add_data(qr_payload)
    qr.make(fit=True)
    qr.print_ascii(invert=True)
    print("\nWaiting for you to scan the QR code (Ctrl+C to cancel)...")

    zc = Zeroconf()
    listener = AdbPairingListener(adb, service_name, password)
    ServiceBrowser(zc, "_adb-tls-pairing._tcp.local.", listener)
    ServiceBrowser(zc, "_adb-tls-connect._tcp.local.", listener)

    try:
        deadline = time.time() + 180
        while time.time() < deadline:
            if listener.connected.is_set():
                print("\nConnected! Your Android phone is ready for wireless deploy & chrome://inspect.")
                return 0
            time.sleep(0.3)
        print("\nTimed out waiting for QR scan.")
        return 1
    except KeyboardInterrupt:
        print("\nCancelled.")
        return 1
    finally:
        zc.close()


if __name__ == "__main__":
    raise SystemExit(main())
