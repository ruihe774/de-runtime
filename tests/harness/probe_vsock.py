#!/usr/bin/env python3
# Copyright 2018-2026 the Deno authors. MIT license.
"""Probes vsock loopback (connecting to cid 1, which needs the vsock_loopback
kernel module), independently of the runtime under test.

Exit 0: available. Exit 3: unavailable; stdout says why. Anything else: the
probe itself failed (an error that does not mean "no vsock loopback"), and the
test runners stop instead of silently skipping the vsock tests.
"""
import errno
import socket
import sys

# The errors that mean the kernel has no vsock (loopback) support.
UNAVAILABLE = {
    errno.EAFNOSUPPORT,  # no vsock address family
    errno.EPROTONOSUPPORT,
    errno.ESOCKTNOSUPPORT,
    errno.ENODEV,  # no transport for the cid
    errno.ENETUNREACH,  # no route to cid 1 (e.g. GitHub-hosted runners)
    errno.EADDRNOTAVAIL,
}


def main():
    if not hasattr(socket, "AF_VSOCK"):
        print("this platform has no AF_VSOCK")
        return 3
    try:
        with socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM) as listener:
            listener.bind((socket.VMADDR_CID_ANY, socket.VMADDR_PORT_ANY))
            listener.listen(1)
            port = listener.getsockname()[1]
            with socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM) as conn:
                conn.settimeout(5)
                conn.connect((1, port))  # VMADDR_CID_LOCAL
    except OSError as e:
        if e.errno in UNAVAILABLE:
            print(f"{errno.errorcode[e.errno]}: {e.strerror}")
            return 3
        raise
    return 0


if __name__ == "__main__":
    sys.exit(main())
