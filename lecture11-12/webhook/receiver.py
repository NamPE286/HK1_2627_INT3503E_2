import hashlib
import hmac
import os

from flask import Flask, jsonify, request

app = Flask(__name__)

WEBHOOK_SECRET = os.environ["WEBHOOK_SECRET"]
SIMULATE_FIRST_FAIL = os.getenv("SIMULATE_FIRST_FAIL", "true").lower() == "true"

PROCESSED_EVENTS = set()
FAILED_ONCE_EVENTS = set()
STATE = {"total_revenue": 0, "orders_paid": []}


def verify_signature(raw_body, signature_header):
    if not signature_header or not signature_header.startswith("sha256="):
        return False

    received = signature_header.split("=", 1)[1]
    expected = hmac.new(
        WEBHOOK_SECRET.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()

    return hmac.compare_digest(received, expected)


@app.post("/webhooks/payment")
def receive_payment_webhook():
    raw_body = request.get_data()
    sig = request.headers.get("X-Webhook-Signature", "")

    if not verify_signature(raw_body, sig):
        return jsonify({"error": "invalid signature"}), 401

    payload = request.get_json(silent=True) or {}
    event_id = payload.get("event_id")
    event_type = payload.get("type")
    data = payload.get("data") or {}

    if not event_id or not event_type:
        return jsonify({"error": "missing event_id or type"}), 400

    # Gia lap server sap o lan nhan dau tien de test retry
    if SIMULATE_FIRST_FAIL and event_id not in FAILED_ONCE_EVENTS:
        FAILED_ONCE_EVENTS.add(event_id)
        return jsonify({"error": "temporary server error", "event_id": event_id}), 500

    # Bo qua su kien da xu ly (idempotency theo event_id)
    if event_id in PROCESSED_EVENTS:
        return jsonify({
            "status": "duplicate_ignored",
            "event_id": event_id,
            "total_revenue": STATE["total_revenue"],
        }), 200

    PROCESSED_EVENTS.add(event_id)
    if event_type == "payment.paid":
        amount = int(data.get("amount", 0))
        STATE["total_revenue"] += amount
        STATE["orders_paid"].append(data.get("order_id"))

    return jsonify({
        "status": "processed",
        "event_id": event_id,
        "total_revenue": STATE["total_revenue"],
    }), 200


@app.get("/stats")
def get_stats():
    return jsonify({
        "processed_count": len(PROCESSED_EVENTS),
        "processed_events": sorted(PROCESSED_EVENTS),
        "total_revenue": STATE["total_revenue"],
        "orders_paid": STATE["orders_paid"],
    }), 200


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5055)
