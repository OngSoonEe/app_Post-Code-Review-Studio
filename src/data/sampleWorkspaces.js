export const SAMPLE_WORKSPACES = [
  {
    id: "pr-webhook-hmac",
    title: "PR #418 — Enforce HMAC-SHA256 Replay Protection on Billing Webhooks",
    repo: "acme-pay/gateway-api",
    base: "a81f2c904e",
    head: "f39d71b82a",
    generated: "2026-12-05T19:42:10",
    summary:
      "Replaces legacy static bearer-token webhook verification with timestamped HMAC-SHA256 signature verification, introduces Redis replay-nonce deduplication, and wires audit-trail emission on rejected payloads.",
    stage3: {
      cmd: "pytest tests/webhooks/test_hmac_verifier.py -q",
      verdict: "11 passed in 0.48s",
      cov: "86%",
      verified: true,
      verify_rc: 0,
      verify_tail: "11 passed in 0.48s"
    },
    components: [
      {
        path: "src/security/hmac_verifier.py",
        change: "A",
        role: "foundation",
        status: "done",
        note: "Constant-time hmac.compare_digest used; check empty secret fallback.",
        order: 1,
        callers: 4,
        narrative:
          "Introduces `verify_webhook_signature(raw_body, header_sig, header_ts, secret)` with a 300-second clock-skew window and Redis `SET NX EX` nonce guard.",
        annotations: [
          {
            line: 24,
            side: "new",
            kind: "key",
            text: "Uses `hmac.compare_digest` over canonical `<timestamp>.<raw_body>` payload to prevent timing side-channels."
          },
          {
            line: 31,
            side: "new",
            kind: "concern",
            text: "If `WEBHOOK_SIGNING_SECRET` env var is unset (`\"\"`), HMAC still computes a valid digest for an empty key instead of raising `ConfigurationError`."
          }
        ]
      },
      {
        path: "src/routes/billing_webhooks.py",
        change: "M",
        role: "core",
        status: "done",
        note: "Raw bytes read prior to JSON parse; replay cache failure defaults open.",
        order: 2,
        callers: 2,
        narrative:
          "Swaps legacy `verify_bearer_token` middleware for `verify_webhook_signature` and logs structured rejection events to `audit_bus`.",
        annotations: [
          {
            line: 18,
            side: "old",
            kind: "key",
            text: "Removed static `Authorization: Bearer` check that lacked payload integrity binding."
          },
          {
            line: 27,
            side: "new",
            kind: "subtle",
            text: "Reads `await request.body()` before JSON deserialization so whitespace normalization cannot invalidate signatures."
          },
          {
            line: 36,
            side: "new",
            kind: "concern",
            text: "Redis `ConnectionError` catches and logs warning but continues execution (fail-open replay window during cache outage)."
          }
        ]
      },
      {
        path: "src/config/settings.py",
        change: "M",
        role: "wiring",
        status: "pending",
        note: "",
        order: 3,
        callers: 19,
        narrative:
          "Adds `WEBHOOK_SIGNING_SECRET` and `WEBHOOK_TOLERANCE_SECONDS = 300` settings fields.",
        annotations: [
          {
            line: 14,
            side: "new",
            kind: "subtle",
            text: "Default empty string `WEBHOOK_SIGNING_SECRET: str = \"\"` enables boot in dev without secret, compounding the empty-key risk."
          }
        ]
      }
    ],
    context_files: [
      {
        path: "tests/webhooks/test_hmac_verifier.py",
        change: "A",
        role: "test",
        status: "done",
        note: "Covers valid sig, stale timestamp, tampered body; missing Redis outage test.",
        order: 4
      },
      {
        path: "docs/runbooks/webhook-rotation.md",
        change: "M",
        role: "docs",
        status: "done",
        note: "Updated dual-secret rollout runbook.",
        order: 5
      }
    ],
    rawDiff: `diff --git a/src/security/hmac_verifier.py b/src/security/hmac_verifier.py
new file mode 100644
index 0000000..81c92a1
--- /dev/null
+++ b/src/security/hmac_verifier.py
@@ -0,0 +1,39 @@
+import hmac
+import hashlib
+import time
+from src.cache.redis_client import redis_conn
+
+class SignatureError(Exception):
+    pass
+
+def verify_webhook_signature(
+    raw_body: bytes,
+    sig_header: str,
+    ts_header: str,
+    secret: str,
+    tolerance_sec: int = 300,
+) -> None:
+    if not sig_header or not ts_header:
+        raise SignatureError("Missing signature or timestamp header")
+    ts = int(ts_header)
+    if abs(int(time.time()) - ts) > tolerance_sec:
+        raise SignatureError("Webhook timestamp outside tolerance window")
+
+    signed_payload = f"{ts}.".encode("utf-8") + raw_body
+    expected = hmac.new(secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
+    if not hmac.compare_digest(expected, sig_header):
+        raise SignatureError("HMAC digest mismatch")
+
+    nonce_key = f"wh_nonce:{sig_header}"
+    if not redis_conn.set(nonce_key, "1", nx=True, ex=tolerance_sec):
+        raise SignatureError("Replay detected for webhook signature")
+
+    # NOTE: secret validation deferred to settings loader
diff --git a/src/routes/billing_webhooks.py b/src/routes/billing_webhooks.py
index 49b102a..e82f911 100644
--- a/src/routes/billing_webhooks.py
+++ b/src/routes/billing_webhooks.py
@@ -14,14 +14,27 @@ from fastapi import APIRouter, Request, HTTPException
-from src.security.legacy_auth import verify_bearer_token
+from redis.exceptions import ConnectionError as RedisConnectionError
+from src.security.hmac_verifier import verify_webhook_signature, SignatureError
 from src.config.settings import settings
 from src.events.audit_bus import emit_security_event
 
 router = APIRouter()
 
 @router.post("/v1/webhooks/stripe")
 async def handle_billing_webhook(request: Request):
-    verify_bearer_token(request.headers.get("Authorization"))
-    payload = await request.json()
+    raw_body = await request.body()
+    try:
+        verify_webhook_signature(
+            raw_body=raw_body,
+            sig_header=request.headers.get("X-Webhook-Signature", ""),
+            ts_header=request.headers.get("X-Webhook-Timestamp", ""),
+            secret=settings.WEBHOOK_SIGNING_SECRET,
+            tolerance_sec=settings.WEBHOOK_TOLERANCE_SECONDS,
+        )
+    except SignatureError as exc:
+        emit_security_event("webhook.signature_rejected", {"reason": str(exc)})
+        raise HTTPException(status_code=401, detail="Invalid webhook signature")
+    except RedisConnectionError:
+        emit_security_event("webhook.replay_cache_degraded", {})
+    payload = await request.json()
     return await process_invoice_event(payload)
diff --git a/src/config/settings.py b/src/config/settings.py
index 918c3b2..c40129f 100644
--- a/src/config/settings.py
+++ b/src/config/settings.py
@@ -10,6 +10,8 @@ class Settings(BaseSettings):
     DATABASE_URL: str
     REDIS_URL: str = "redis://localhost:6379/0"
-    WEBHOOK_BEARER_TOKEN: str = ""
+    WEBHOOK_SIGNING_SECRET: str = ""
+    WEBHOOK_TOLERANCE_SECONDS: int = 300
 
 settings = Settings()
diff --git a/tests/webhooks/test_hmac_verifier.py b/tests/webhooks/test_hmac_verifier.py
new file mode 100644
index 0000000..7ab19e3
--- /dev/null
+++ b/tests/webhooks/test_hmac_verifier.py
@@ -0,0 +1,22 @@
+import time, hmac, hashlib, pytest
+from src.security.hmac_verifier import verify_webhook_signature, SignatureError
+
+def test_valid_hmac_passes(fake_redis):
+    body = b'{"id":"evt_1","type":"invoice.paid"}'
+    ts = str(int(time.time()))
+    sig = hmac.new(b"topsecret", f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
+    verify_webhook_signature(body, sig, ts, "topsecret")
+
+def test_tampered_body_rejected(fake_redis):
+    ts = str(int(time.time()))
+    sig = hmac.new(b"topsecret", f"{ts}.".encode() + b"{}", hashlib.sha256).hexdigest()
+    with pytest.raises(SignatureError):
+        verify_webhook_signature(b'{"tampered":true}', sig, ts, "topsecret")
`,
    c4: {
      before: `flowchart TB
  ext["Stripe Webhook Sender\\n[External System]"]
  subgraph gw["Gateway API Container"]
    route["billing_webhooks.py\\n[FastAPI Router]"]
    legacy["legacy_auth.py\\n[Bearer Token Check]"]
    proc["invoice_processor.py\\n[Domain Service]"]
  end
  ext -->|"POST /v1/webhooks/stripe"| route
  route -->|"verify_bearer_token()"| legacy
  route -->|"process_invoice_event()"| proc`,
      after: `flowchart TB
  ext["Stripe Webhook Sender\\n[External System]"]
  redis[("Redis Nonce Cache\\n[Infrastructure]")]
  subgraph gw["Gateway API Container"]
    route["billing_webhooks.py\\n[FastAPI Router]"]
    hmac["hmac_verifier.py\\n[HMAC + Timestamp Verifier]"]
    cfg["settings.py\\n[Pydantic Settings]"]
    audit["audit_bus.py\\n[Security Event Emitter]"]
    proc["invoice_processor.py\\n[Domain Service]"]
  end
  ext -->|"POST + X-Webhook-Signature"| route
  route -->|"verify_webhook_signature()"| hmac
  route -->|"reads secret"| cfg
  hmac -->|"SET NX EX wh_nonce"| redis
  route -->|"emit_security_event()"| audit
  route -->|"process_invoice_event()"| proc`,
      diff: `flowchart TB
  ext["Stripe Webhook Sender\\n[External System]"]
  redis[("Redis Nonce Cache\\n[Infrastructure]")]
  subgraph gw["Gateway API Container"]
    route["billing_webhooks.py\\n[MODIFIED: Raw-body HMAC + Audit]"]:::modified
    legacy["legacy_auth.py\\n[REMOVED: Static Bearer Auth]"]:::removed
    hmac["hmac_verifier.py\\n[ADDED: HMAC-SHA256 + Nonce Guard]"]:::added
    cfg["settings.py\\n[MODIFIED: Signing Secret Config]"]:::modified
    audit["audit_bus.py\\n[Unchanged Audit Sink]"]
    proc["invoice_processor.py\\n[Unchanged Domain Service]"]
  end
  ext -->|"POST /v1/webhooks/stripe"| route
  route -.->|"removed call"| legacy
  route -->|"verify_webhook_signature()"| hmac
  route -->|"reads WEBHOOK_SIGNING_SECRET"| cfg
  hmac -->|"SET NX EX 300s"| redis
  route -->|"on SignatureError / RedisError"| audit
  route -->|"verified payload"| proc

  classDef added fill:#14532d,stroke:#22c55e,stroke-width:2px,color:#f0fdf4;
  classDef modified fill:#78350f,stroke:#f59e0b,stroke-width:2px,color:#fffbeb;
  classDef removed fill:#7f1d1d,stroke:#ef4444,stroke-width:2px,stroke-dasharray: 5 5,color:#fef2f2;`,
      boundaries: [
        {
          component: "src/security/hmac_verifier.py",
          change: "Added",
          boundary: "External Ingress -> Trust Verification",
          impact: "New cryptographic verification & Redis state dependency on every webhook POST."
        },
        {
          component: "src/routes/billing_webhooks.py",
          change: "Modified",
          boundary: "HTTP Edge -> Domain Service",
          impact: "Swaps static token header for raw-byte HMAC; emits security telemetry."
        },
        {
          component: "src/security/legacy_auth.py",
          change: "Removed (Unwired)",
          boundary: "HTTP Edge",
          impact: "Eliminates shared static bearer token attack surface."
        }
      ]
    },
    walkthrough: {
      sequenceDiagram: `sequenceDiagram
  autonumber
  participant S as Webhook Sender
  participant R as billing_webhooks.py
  participant V as hmac_verifier.py
  participant C as Redis Nonce Store
  participant A as audit_bus.py
  S->>R: POST /v1/webhooks/stripe (raw bytes + sig + ts)
  R->>V: verify_webhook_signature(raw_body, sig, ts, secret)
  V->>V: Check |now - ts| <= 300s & hmac.compare_digest
  V->>C: SET wh_nonce:<sig> "1" NX EX 300
  alt Valid & Fresh Nonce
    C-->>V: OK
    V-->>R: Verified
    R->>R: process_invoice_event(payload)
  else Invalid Sig or Replay
    V-->>R: raise SignatureError
    R->>A: emit_security_event("webhook.signature_rejected")
    R-->>S: 401 Unauthorized
  end`
    },
    security: {
      riskLevel: "HIGH",
      codebaseScale: "MEDIUM",
      blastRadiusSummary: "19 transitive callers read `settings.py`; 2 payment webhook routes depend on `billing_webhooks.py`.",
      blastDiagram: `flowchart LR
  cfg["settings.py\\n(19 callers)"]:::modified --> route["billing_webhooks.py\\n(2 routes)"]:::modified
  hmac["hmac_verifier.py\\n(new verifier)"]:::added --> route
  redis[("Redis Cache")] -.->|"fail-open on ConnectionError"| route
  route --> inv["process_invoice_event()\\n[Ledger Mutation]"]:::risk

  classDef added fill:#14532d,stroke:#22c55e,color:#fff;
  classDef modified fill:#78350f,stroke:#f59e0b,color:#fff;
  classDef risk fill:#7f1d1d,stroke:#ef4444,stroke-width:2px,color:#fff;`,
      findings: [
        {
          id: "DR-001",
          severity: "HIGH",
          cwe: "CWE-347: Improper Verification of Cryptographic Signature",
          file: "src/config/settings.py:13 & src/security/hmac_verifier.py:22",
          title: "Empty Default WEBHOOK_SIGNING_SECRET Allows Forged Signatures",
          evidence:
            "`settings.py` defaults `WEBHOOK_SIGNING_SECRET: str = \"\"` and `verify_webhook_signature` does not reject an empty secret.",
          poc:
            "If deployed without `WEBHOOK_SIGNING_SECRET` set in env, an attacker computes `HMAC-SHA256(\"\", \"<ts>.<malicious_json>\")` and passes authentication.",
          remediation:
            "Raise `RuntimeError(\"WEBHOOK_SIGNING_SECRET must be >= 32 bytes\")` during startup validation and guard `if not secret or len(secret) < 32` inside `verify_webhook_signature`."
        },
        {
          id: "DR-002",
          severity: "MEDIUM",
          cwe: "CWE-294: Authentication Bypass by Capture-Replay",
          file: "src/routes/billing_webhooks.py:36",
          title: "Fail-Open Catch on RedisConnectionError Disables Replay Protection",
          evidence:
            "`except RedisConnectionError:` logs `webhook.replay_cache_degraded` and proceeds directly to `process_invoice_event(payload)`.",
          poc:
            "During Redis restarts or network partition, any captured webhook within the 5-minute timestamp window can be replayed repeatedly.",
          remediation:
            "Return HTTP 503 Service Unavailable on `RedisConnectionError` so Stripe retries with exponential backoff once Redis recovers, or enforce idempotency on `event.id` in PostgreSQL."
        },
        {
          id: "DR-003",
          severity: "LOW",
          cwe: "CWE-20: Improper Input Validation",
          file: "src/security/hmac_verifier.py:18",
          title: "Non-Numeric X-Webhook-Timestamp Raises Unhandled ValueError (HTTP 500)",
          evidence:
            "`ts = int(ts_header)` raises `ValueError` instead of `SignatureError` when `X-Webhook-Timestamp: abc` is sent.",
          poc: "Sending `X-Webhook-Timestamp: NaN` triggers unhandled 500 error noise instead of clean 401.",
          remediation: "Wrap `int(ts_header)` in `try ... except ValueError: raise SignatureError(\"Malformed timestamp\")`."
        }
      ],
      coverageMatrix: [
        { symbol: "verify_webhook_signature (valid + tampered)", file: "src/security/hmac_verifier.py", status: "covered", testRef: "tests/webhooks/test_hmac_verifier.py::test_valid_hmac_passes" },
        { symbol: "verify_webhook_signature (empty secret guard)", file: "src/security/hmac_verifier.py", status: "uncovered", testRef: "Missing negative unit test" },
        { symbol: "handle_billing_webhook (RedisConnectionError branch)", file: "src/routes/billing_webhooks.py", status: "uncovered", testRef: "No fault-injection test" }
      ]
    },
    artifacts: {
      diffComponentMd: `# C4 Component Diff — PR #418

## Summary
Replaces static bearer token authentication on \`/v1/webhooks/stripe\` with timestamped HMAC-SHA256 verification (\`hmac_verifier.py\`) backed by a 300-second Redis \`SET NX EX\` replay cache.

\`\`\`mermaid
flowchart LR
  Stripe[Stripe Webhook] --> Route[billing_webhooks.py]
  Route --> Verifier[hmac_verifier.py]
  Verifier --> Redis[(Redis Nonce Cache)]
\`\`\`
`,
      postChangeReviewMd: `# Post-Change Review — gateway-api

**Base:** a81f2c904e  **Head:** f39d71b82a  **Ledger:** .post-change-review/state.json

## 1. High level
Structural shift from stateless static bearer header to HMAC-SHA256 raw-body verification + stateful Redis nonce deduplication.

## 2. Component-by-component
### src/security/hmac_verifier.py
- Constant-time digest comparison confirmed (\`hmac.compare_digest\`).
- **Action needed:** Reject empty \`secret\` parameter and catch \`ValueError\` on \`int(ts_header)\`.

### src/routes/billing_webhooks.py
- Reads raw request bytes before JSON parsing.
- **Action needed:** Decide whether \`RedisConnectionError\` should return \`503\` so upstream retries safely.

### src/config/settings.py
- Pending sign-off: remove empty default \`""\` for \`WEBHOOK_SIGNING_SECRET\`.

## 3. Test reality
- Command: \`pytest tests/webhooks/test_hmac_verifier.py -q\`
- Verdict: \`11 passed in 0.48s\` (86% line coverage on modified files; Redis outage branch uncovered).
`
    }
  },
  {
    id: "pr-ledger-batch",
    title: "PR #502 — Async Idempotent Settlement Batch Worker",
    repo: "acme-pay/ledger-core",
    base: "77c019ab12",
    head: "94e820dc41",
    generated: "2026-12-06T01:15:00",
    summary:
      "Extracts synchronous end-of-day settlement loop into chunked `SELECT ... FOR UPDATE SKIP LOCKED` worker batches with deterministic idempotency keys.",
    stage3: {
      cmd: "pytest tests/settlement/ -q",
      verdict: "18 passed in 1.12s",
      cov: "94%",
      verified: true,
      verify_rc: 0,
      verify_tail: "18 passed in 1.12s"
    },
    components: [
      {
        path: "src/ledger/batch_worker.py",
        change: "A",
        role: "core",
        status: "done",
        note: "Uses SKIP LOCKED with 250-row chunk commits.",
        order: 1,
        callers: 2,
        narrative: "Implements `run_settlement_batch(batch_size=250)` using row-level lock skipping so multiple workers scale horizontally without double-settling.",
        annotations: [
          {
            line: 11,
            side: "new",
            kind: "key",
            text: "`FOR UPDATE SKIP LOCKED` prevents worker contention across concurrent pods."
          }
        ]
      }
    ],
    context_files: [
      {
        path: "tests/settlement/test_batch_worker.py",
        change: "A",
        role: "test",
        status: "done",
        note: "Concurrent worker lock test included.",
        order: 2
      }
    ],
    rawDiff: `diff --git a/src/ledger/batch_worker.py b/src/ledger/batch_worker.py
new file mode 100644
index 0000000..32f801c
--- /dev/null
+++ b/src/ledger/batch_worker.py
@@ -0,0 +1,16 @@
+from src.db import session_scope
+
+SQL_CLAIM = (
+    "SELECT id, amount_cents, account_id FROM pending_settlements "
+    "WHERE status = 'QUEUED' ORDER BY created_at ASC "
+    "LIMIT :limit FOR UPDATE SKIP LOCKED"
+)
+
+def run_settlement_batch(batch_size: int = 250) -> int:
+    with session_scope() as db:
+        rows = db.execute(SQL_CLAIM, {"limit": batch_size}).fetchall()
+        for row in rows:
+            db.execute(
+                "UPDATE pending_settlements SET status = 'SETTLED' WHERE id = :id",
+                {"id": row.id},
+            )
+        return len(rows)
`,
    c4: {
      before: `flowchart LR
  cron["Nightly Cron"] --> mono["monolithic_settler.py\\n[Single-Thread Full Table Lock]"]
  mono --> db[("PostgreSQL Ledger")]`,
      after: `flowchart LR
  sched["Worker Pool (x4 Pods)"] --> worker["batch_worker.py\\n[Chunked SKIP LOCKED Worker]"]
  worker --> db[("PostgreSQL Ledger")]`,
      diff: `flowchart LR
  sched["Worker Pool (x4 Pods)"]:::added --> worker["batch_worker.py\\n[ADDED: Chunked SKIP LOCKED]"]:::added
  mono["monolithic_settler.py\\n[REMOVED: Full Table Scan]"]:::removed -.-> db[("PostgreSQL Ledger")]
  worker --> db
  classDef added fill:#14532d,stroke:#22c55e,stroke-width:2px,color:#f0fdf4;
  classDef removed fill:#7f1d1d,stroke:#ef4444,stroke-dasharray: 5 5,color:#fef2f2;`,
      boundaries: [
        {
          component: "src/ledger/batch_worker.py",
          change: "Added",
          boundary: "Worker Pool -> PostgreSQL",
          impact: "Replaces long-running transaction with bounded 250-row lock batches."
        }
      ]
    },
    walkthrough: {
      sequenceDiagram: `sequenceDiagram
  participant W as Worker Pod
  participant DB as PostgreSQL
  W->>DB: SELECT ... LIMIT 250 FOR UPDATE SKIP LOCKED
  DB-->>W: Locked Batch Rows
  W->>DB: UPDATE status = 'SETTLED' & COMMIT`
    },
    security: {
      riskLevel: "LOW",
      codebaseScale: "SMALL",
      blastRadiusSummary: "Isolated to `pending_settlements` worker queue; parameterized SQL queries used throughout.",
      blastDiagram: `flowchart LR
  w["batch_worker.py"]:::added --> tbl[("pending_settlements")]`,
      findings: [],
      coverageMatrix: [
        { symbol: "run_settlement_batch", file: "src/ledger/batch_worker.py", status: "covered", testRef: "tests/settlement/test_batch_worker.py" }
      ]
    },
    artifacts: {
      diffComponentMd: `# C4 Component Diff — PR #502\n\n## Summary\nMoves nightly single-process settlement into concurrent \`SKIP LOCKED\` batch workers.\n`,
      postChangeReviewMd: `# Post-Change Review — ledger-core\n\nAll stages verified and complete.\n`
    }
  }
];
