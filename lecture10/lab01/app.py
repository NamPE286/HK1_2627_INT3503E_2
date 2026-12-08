from flask import Flask, jsonify, request

app = Flask(__name__)

ITEMS = [{"id": 1, "name": "notebook"}]
_next_id = 2


@app.get("/healthz")
def healthz():
    return jsonify({"status": "ok"}), 200


@app.get("/readyz")
def readyz():
    return jsonify({"status": "ready"}), 200


@app.get("/api/items")
def list_items():
    return jsonify({"items": ITEMS}), 200


@app.post("/api/items")
def create_item():
    global _next_id
    body = request.get_json(silent=True) or {}
    name = (body.get("name") or "").strip()

    if not name:
        return jsonify({"error": "name is required"}), 400

    item = {"id": _next_id, "name": name}
    _next_id += 1
    ITEMS.append(item)

    return jsonify(item), 201


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000)
