export const SAMPLE_REVIEW_INPUT = {
  title: "Enforce timestamped HMAC-SHA256 verification on webhook ingress",
  repo: "acme/payments-service",
  base: "a81f2c90",
  head: "f39d71b8",
  rawDiff: `diff --git a/src/security/hmac_verifier.py b/src/security/hmac_verifier.py
new file mode 100644
index 0000000..81c92a1
--- /dev/null
+++ b/src/security/hmac_verifier.py
@@ -0,0 +1,33 @@
+import hashlib
+import hmac
+import time
+from src.infra.redis_store import redis_client
+
+class WebhookSignatureError(Exception):
+    pass
+
+def verify_webhook_payload(
+    raw_body: bytes,
+    signature: str,
+    timestamp: str,
+    secret: str,
+    tolerance_seconds: int = 300,
+) -> None:
+    if not signature or not timestamp:
+        raise WebhookSignatureError("Missing signature headers")
+    ts = int(timestamp)
+    if abs(int(time.time()) - ts) > tolerance_seconds:
+        raise WebhookSignatureError("Timestamp outside replay window")
+
+    message = f"{ts}.".encode("utf-8") + raw_body
+    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
+    if not hmac.compare_digest(expected, signature):
+        raise WebhookSignatureError("Signature mismatch")
+
+    if not redis_client.set(f"nonce:{signature}", "1", nx=True, ex=tolerance_seconds):
+        raise WebhookSignatureError("Duplicate webhook replay")
diff --git a/src/api/webhook_routes.py b/src/api/webhook_routes.py
index 49b102a..e82f911 100644
--- a/src/api/webhook_routes.py
+++ b/src/api/webhook_routes.py
@@ -8,13 +8,25 @@ from fastapi import APIRouter, HTTPException, Request
-from src.security.static_token import check_bearer_header
+from redis.exceptions import RedisError
+from src.security.hmac_verifier import WebhookSignatureError, verify_webhook_payload
 from src.config import settings
 
 router = APIRouter()
 
 @router.post("/webhooks/billing")
 async def receive_billing_event(request: Request):
-    check_bearer_header(request.headers.get("Authorization"))
-    event = await request.json()
+    raw_body = await request.body()
+    try:
+        verify_webhook_payload(
+            raw_body=raw_body,
+            signature=request.headers.get("X-Signature", ""),
+            timestamp=request.headers.get("X-Timestamp", ""),
+            secret=settings.WEBHOOK_SECRET,
+        )
+    except WebhookSignatureError:
+        raise HTTPException(status_code=401, detail="Invalid signature")
+    except RedisError:
+        pass
+    event = await request.json()
     return await apply_invoice_settlement(event)
diff --git a/src/config.py b/src/config.py
index 918c3b2..c40129f 100644
--- a/src/config.py
+++ b/src/config.py
@@ -4,5 +4,6 @@ class Settings:
     DATABASE_URL: str = "postgresql://localhost/payments"
-    WEBHOOK_BEARER_TOKEN: str = ""
+    WEBHOOK_SECRET: str = ""
 
 settings = Settings()
diff --git a/tests/test_hmac_verifier.py b/tests/test_hmac_verifier.py
new file mode 100644
index 0000000..7ab19e3
--- /dev/null
+++ b/tests/test_hmac_verifier.py
@@ -0,0 +1,15 @@
+import hashlib, hmac, time, pytest
+from src.security.hmac_verifier import verify_webhook_payload, WebhookSignatureError
+
+def test_valid_signature(mock_redis):
+    body = b'{"id":"evt_1"}'
+    ts = str(int(time.time()))
+    sig = hmac.new(b"s3cr3t", f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
+    verify_webhook_payload(body, sig, ts, "s3cr3t")
`
};
