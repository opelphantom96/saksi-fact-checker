#!/usr/bin/env python3
"""Enable workers.dev routing for a Worker script via the Cloudflare API.

The multipart script upload does not attach a *.workers.dev route by
itself (error 1042 on first request). The settings endpoint carries the
workers_dev toggle. Uses the registered custom.cloudflare credential
through the same surrogate mechanism as cloudflare.py.
"""
import json
import sys
import urllib.error
import urllib.request

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

BASE = "https://api.cloudflare.com/client/v4"
ACCOUNT = "955134da047fb803a7240acd6eccd2d9"
SCRIPT = sys.argv[1] if len(sys.argv) > 1 else "saksi"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused")


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    add_surrogate_to_request(req, "custom.cloudflare", allowed_hosts=["api.cloudflare.com"])
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=60) as resp:
            return resp.status, read_json_response(resp)
    except urllib.error.HTTPError as e:
        try:
            detail = e.read().decode()[:2000]
        except Exception:
            detail = ""
        return e.code, {"error": detail}


if __name__ == "__main__":
    status, payload = call("GET", f"/accounts/{ACCOUNT}/workers/scripts/{SCRIPT}/settings")
    print("GET settings:", status, json.dumps(payload, indent=2)[:1500])
    status, payload = call("PATCH", f"/accounts/{ACCOUNT}/workers/scripts/{SCRIPT}/settings",
                           {"workers_dev": True})
    print("PATCH workers_dev=true:", status, json.dumps(payload, indent=2)[:1500])
