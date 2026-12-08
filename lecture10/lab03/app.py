from flask import Flask, jsonify, request
from prometheus_flask_exporter import PrometheusMetrics

app = Flask(__name__)
metrics = PrometheusMetrics(app)

ORDERS = []
_next_id = 1


@app.get("/health")
def health():
    return "ok", 200


@app.get("/orders")
def list_orders():
    return jsonify({"orders": ORDERS, "total": len(ORDERS)}), 200


@app.post("/orders")
def create_order():
    global _next_id
    body = request.get_json(silent=True) or {}
    item = (body.get("item") or "book").strip()
    order = {"id": _next_id, "item": item}
    _next_id += 1
    ORDERS.append(order)

    return jsonify(order), 201


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000)
