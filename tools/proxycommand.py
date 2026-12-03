#!/usr/bin/env python3
"""SSH ProxyCommand: relay stdio through the sandbox HTTP egress proxy.

Reads the proxy URL (with credentials) from the HTTPS_PROXY / https_proxy
environment variable only — the credential never appears in argv, files or
logs. Used so `ssh` can reach localhost.run / serveo.net through the
egress proxy, which otherwise resets direct port-22 connections.

Usage (from ssh):  ProxyCommand python3 proxycommand.py %h %p
"""
import os
import socket
import sys
import urllib.parse


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: proxycommand.py <host> <port>", file=sys.stderr)
        return 2
    host, port = sys.argv[1], int(sys.argv[2])
    proxy_url = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or ""
    u = urllib.parse.urlparse(proxy_url)
    if not u.hostname:
        print("proxycommand: no HTTPS_PROXY in env", file=sys.stderr)
        return 2
    # Plain TCP to the proxy, then HTTP CONNECT (with basic auth if present).
    sock = socket.create_connection((u.hostname, u.port or 3128), timeout=30)
    target = f"{host}:{port}"
    req = f"CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n"
    if u.username:
        import base64
        creds = urllib.parse.unquote(u.username)
        if u.password:
            creds += ":" + urllib.parse.unquote(u.password)
        req += "Proxy-Authorization: Basic " + base64.b64encode(creds.encode()).decode() + "\r\n"
    req += "\r\n"
    sock.sendall(req.encode())
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = sock.recv(4096)
        if not chunk:
            print("proxycommand: proxy closed connection", file=sys.stderr)
            return 1
        buf += chunk
    status = buf.split(b"\r\n", 1)[0].decode("latin1", "replace")
    if " 200 " not in status:
        print(f"proxycommand: CONNECT failed: {status}", file=sys.stderr)
        return 1
    # Relay stdio <-> socket on two threads.
    import threading

    def stdin_to_sock():
        try:
            while True:
                data = sys.stdin.buffer.read(8192)
                if not data:
                    break
                sock.sendall(data)
        except Exception:
            pass
        finally:
            try:
                sock.shutdown(socket.SHUT_WR)
            except Exception:
                pass

    def sock_to_stdout():
        try:
            while True:
                data = sock.recv(8192)
                if not data:
                    break
                sys.stdout.buffer.write(data)
                sys.stdout.buffer.flush()
        except Exception:
            pass

    t1 = threading.Thread(target=stdin_to_sock, daemon=True)
    t2 = threading.Thread(target=sock_to_stdout, daemon=True)
    t1.start()
    t2.start()
    t1.join()
    t2.join()
    return 0


if __name__ == "__main__":
    sys.exit(main())
