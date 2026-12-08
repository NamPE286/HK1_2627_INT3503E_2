from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
import time

import requests

WEBHOOK_URL = os.getenv("WEBHOOK_URL", "http://127.0.0.1:5055/webhooks/payment")
STATS_URL = os.getenv("STATS_URL", "http://127.0.0.1:5055/stats")
WEBHOOK_SECRET = os.environ["WEBHOOK_SECRET"]


def sign_payload(raw_bytes, secret):
    digest = hmac.new(secret.encode("utf-8"), raw_bytes, hashlib.sha256).hexdigest()

    return f"sha256={digest}"


def send_with_retry(event, max_attempts=3):
    raw = json.dumps(event).encode("utf-8")
    sig = sign_payload(raw, WEBHOOK_SECRET)
    headers = {
        "Content-Type": "application/json",
        "X-Webhook-Signature": sig,
        "X-Event-Id": event["event_id"],
    }

    for attempt in range(1, max_attempts + 1):
        res = requests.post(WEBHOOK_URL, data=raw, headers=headers, timeout=5)
        print(f"  [attempt {attempt}] HTTP {res.status_code} -> {res.json()}")

        if res.status_code < 500:
            return res

        delay = 0.5 * (2 ** (attempt - 1))
        print(f"  -> Receiver loi 5xx, cho {delay:.1f}s roi retry...")
        time.sleep(delay)

    return None


def main():
    event = {
        "event_id": "evt_pay_001",
        "type": "payment.paid",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "data": {
            "payment_id": "pay_9001",
            "order_id": "ord_101",
            "amount": 250000,
            "currency": "VND",
            "status": "paid",
        },
    }

    print("1) Gui su kien payment.paid (lan 1 receiver gia lap 500 -> sender retry):")
    send_with_retry(event)

    print("\n2) Gui trung cung event_id (kiem tra idempotency / deduplication):")
    send_with_retry(event)

    print("\n3) Gui voi chu ky gia mao (kiem tra xac thuc HMAC -> 401):")
    raw = json.dumps(event).encode("utf-8")
    bad_res = requests.post(
        WEBHOOK_URL,
        data=raw,
        headers={
            "Content-Type": "application/json",
            "X-Webhook-Signature": "sha256=invalid-signature",
        },
        timeout=5,
    )
    print(f"  [bad sig] HTTP {bad_res.status_code} -> {bad_res.json()}")

    print("\n4) Kiem tra doanh thu merchant (GET /stats -> chi cong 1 lan):")
    stats = requests.get(STATS_URL, timeout=5).json()
    print(f"  {json.dumps(stats)}")


if __name__ == "__main__":
    main()
