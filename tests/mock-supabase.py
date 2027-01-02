#!/usr/bin/env python3
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse

CAPTURE = os.environ.get("MOCK_SUPABASE_CAPTURE", "/tmp/unknown-admin-mock-supabase.jsonl")
KEY_ID = "019f0d31-8b76-4abc-9def-0123456789ab"
USER_IDS = {
    "reseller": "019f0d31-8b76-4abc-9def-0123456789ac",
    "owner_delegate": "019f0d31-8b76-4abc-9def-0123456789ad",
}
PANEL_USERS = {}


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        path = urlparse(self.path).path
        raw = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        try:
            body = json.loads(raw or b"{}")
        except json.JSONDecodeError:
            body = {}
        with open(CAPTURE, "a", encoding="utf-8") as stream:
            stream.write(json.dumps({"path": path, "body": body}, ensure_ascii=False) + "\n")

        if path.endswith("/admin_dashboard"):
            result = {"total_keys": 3, "active_keys": 2, "bound_devices": 1, "expiring_soon": 0}
        elif path.endswith("/admin_list_panel_users"):
            account_type = body.get("p_account_type")
            result = [
                {key: value for key, value in user.items() if key != "password_hash"}
                for user in PANEL_USERS.values()
                if account_type is None or user["account_type"] == account_type
            ]
        elif path.endswith("/admin_find_panel_user"):
            user = next((item for item in PANEL_USERS.values() if item["username"].lower() == str(body.get("p_username", "")).lower()), None)
            result = [user] if user else []
        elif path.endswith("/admin_get_panel_user_session"):
            user = next((item for item in PANEL_USERS.values() if item["id"] == body.get("p_user_id")), None)
            result = [{key: value for key, value in user.items() if key != "password_hash"}] if user else []
        elif path.endswith("/admin_create_panel_user"):
            account_type = body.get("p_account_type")
            username = str(body.get("p_username", ""))
            user_id = USER_IDS.get(account_type, KEY_ID)
            user = {
                "id": user_id,
                "username": username,
                "account_type": account_type,
                "password_hash": body.get("p_password_hash", ""),
                "permissions": body.get("p_permissions", []),
                "active": True,
                "created_at": "2027-01-01T00:00:00Z",
                "updated_at": "2027-01-01T00:00:00Z",
            }
            PANEL_USERS[username.lower()] = user
            result = [{key: value for key, value in user.items() if key not in ("password_hash", "updated_at")}]
        elif path.endswith("/admin_update_panel_user"):
            user = next((item for item in PANEL_USERS.values() if item["id"] == body.get("p_user_id")), None)
            if user:
                if body.get("p_permissions") is not None:
                    user["permissions"] = body["p_permissions"]
                if body.get("p_active") is not None:
                    user["active"] = body["p_active"]
                if body.get("p_password_hash") is not None:
                    user["password_hash"] = body["p_password_hash"]
                user["updated_at"] = "2027-01-02T00:00:00Z"
                result = [{key: value for key, value in user.items() if key not in ("password_hash", "created_at")}]
            else:
                result = []
        elif path.endswith("/admin_panel_statistics"):
            result = {
                "daily_activity": [{"date": "2027-01-01", "generated": 2, "activated": 1, "validated": 4, "resets": 0}],
                "products": [{"product": "PROXY", "total": 3, "active": 2}],
                "statuses": [{"status": "active", "count": 2}, {"status": "revoked", "count": 1}],
            }
        elif path.endswith("/admin_list_keys") or path.endswith("/admin_recent_events") or path.endswith("/admin_list_app_versions"):
            result = []
        elif path.endswith("/admin_create_keys"):
            result = [
                {"id": KEY_ID, "product": body.get("p_product"), "key_code": code, "status": "active", "duration_days": body.get("p_duration_days"), "expires_at": "2030-01-01T00:00:00Z"}
                for code in body.get("p_key_codes", [])
            ]
        elif path.endswith("/get_cs2_update_policy"):
            result = [{"allowed": True, "update_available": False, "reason": "current"}]
        elif path.endswith("/validate_access_key"):
            result = [{"valid": True, "reason": "activated", "key_id": KEY_ID, "expires_at": "2030-01-01T00:00:00Z"}]
        elif path.endswith("/admin_upsert_app_version") or path.endswith("/admin_set_app_version_enabled") or path.endswith("/admin_update_key") or path.endswith("/admin_reset_device"):
            result = {"id": KEY_ID, "ok": True}
        else:
            result = []
        encoded = json.dumps(result).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def log_message(self, *_args):
        return


HTTPServer(("127.0.0.1", int(os.environ.get("MOCK_SUPABASE_PORT", "18090"))), Handler).serve_forever()
