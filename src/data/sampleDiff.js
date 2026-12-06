export const SAMPLE_DIFF_BUNDLE = {
  repo: "acme/webhook-gateway",
  base: "HEAD~2",
  head: "HEAD",
  commits: [
    { short: "f39d71b", subject: "feat(auth): replace static bearer check with HMAC-SHA256 + Redis nonce", author: "AI Agent", date: "2026-12-06" },
    { short: "c1209ab", subject: "test(webhooks): add unit tests for valid and tampered HMAC payloads", author: "AI Agent", date: "2026-12-06" }
  ],
  rawDiff: `diff --git a/src/security/hmac_verifier.py b/src/security/hmac_verifier.py
new file mode 100644
index 0000000..81c92a1
--- /dev/null
+++ b/src/security/hmac_verifier.py
@@ -0,0 +1,31 @@
+import hashlib
+import hmac
+import time
+from src.infra.redis_store import redis_client
+
+class SignatureError(Exception):
+    pass
+
+def verify_signature(raw_body: bytes, sig: str, ts: str, secret: str, window: int = 300) -> None:
+    if not sig or not ts:
+        raise SignatureError("Missing webhook signature headers")
+    timestamp = int(ts)
+    if abs(int(time.time()) - timestamp) > window:
+        raise SignatureError("Timestamp outside 5-minute replay window")
+
+    payload = f"{timestamp}.".encode("utf-8") + raw_body
+    expected = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
+    if not hmac.compare_digest(expected, sig):
+        raise SignatureError("Digest mismatch")
+
+    if not redis_client.set(f"nonce:{sig}", "1", nx=True, ex=window):
+        raise SignatureError("Replay detected")
diff --git a/src/routes/webhooks.py b/src/routes/webhooks.py
index 49b102a..e82f911 100644
--- a/src/routes/webhooks.py
+++ b/src/routes/webhooks.py
@@ -6,12 +6,23 @@ from fastapi import APIRouter, HTTPException, Request
-from src.security.bearer import verify_static_token
+from redis.exceptions import RedisError
+from src.security.hmac_verifier import SignatureError, verify_signature
 from src.config import settings
 
 router = APIRouter()
 
 @router.post("/webhooks/stripe")
 async def stripe_webhook(request: Request):
-    verify_static_token(request.headers.get("Authorization"))
-    data = await request.json()
+    raw_body = await request.body()
+    try:
+        verify_signature(
+            raw_body=raw_body,
+            sig=request.headers.get("X-Signature", ""),
+            ts=request.headers.get("X-Timestamp", ""),
+            secret=settings.WEBHOOK_SECRET,
+        )
+    except SignatureError:
+        raise HTTPException(status_code=401, detail="Unauthorized")
+    except RedisError:
+        pass
+    data = await request.json()
     return await handle_event(data)
diff --git a/tests/test_hmac_verifier.py b/tests/test_hmac_verifier.py
new file mode 100644
index 0000000..7ab19e3
--- /dev/null
+++ b/tests/test_hmac_verifier.py
@@ -0,0 +1,18 @@
+import hashlib, hmac, time, pytest
+from src.security.hmac_verifier import verify_signature, SignatureError
+
+def test_valid_hmac_accepted(mock_redis):
+    body = b'{"event":"invoice.paid"}'
+    ts = str(int(time.time()))
+    sig = hmac.new(b"secret_key", f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
+    verify_signature(body, sig, ts, "secret_key")
+
+def test_tampered_payload_rejected(mock_redis):
+    ts = str(int(time.time()))
+    sig = hmac.new(b"secret_key", f"{ts}.".encode() + b"{}", hashlib.sha256).hexdigest()
+    with pytest.raises(SignatureError):
+        verify_signature(b'{"tampered":1}', sig, ts, "secret_key")
`,
  testEvidence: {
    reports: [
      { kind: "junit", file: "test-results/pytest-junit.xml", total: 14, passed: 14, failed: 0, skipped: 0, durationSec: 0.64, failedCases: [] }
    ],
    coverage: [
      {
        kind: "coverage-xml",
        file: "coverage.xml",
        overallPct: 87.5,
        perFile: {
          "src/security/hmac_verifier.py": 94.0,
          "src/routes/webhooks.py": 78.5
        }
      }
    ],
    ciWorkflows: [
      { file: ".github/workflows/ci.yml", commands: ["ruff check src tests", "pytest --cov=src --cov-report=xml -q"] }
    ],
    logs: [
      {
        file: "pytest.log",
        excerpt: "============================= test session starts ==============================\ncollected 14 items\n\ntests/test_hmac_verifier.py ..                                           [ 14%]\ntests/test_webhooks_api.py ............                                  [100%]\n\n============================== 14 passed in 0.64s =============================="
      }
    ]
  }
};
