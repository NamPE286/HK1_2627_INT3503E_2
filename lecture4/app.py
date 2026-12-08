from pathlib import Path
from uuid import uuid4

import yaml
from flask import Flask, Response, jsonify, request

app = Flask(__name__)

SPEC_PATH = Path(__file__).parent / "tasks-api.yaml"
VALID_STATUSES = {"todo", "in_progress", "done"}
VALID_PRIORITIES = {"low", "medium", "high"}

TASKS = {
    "11111111-1111-4111-8111-111111111111": {
        "id": "11111111-1111-4111-8111-111111111111",
        "title": "Viet OpenAPI spec cho Tasks API",
        "status": "in_progress",
        "priority": "high",
        "dueDate": "2026-10-15",
        "assigneeId": "sv01",
    }
}

SWAGGER_HTML = """<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8" />
    <title>Tasks API - Swagger UI</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
        SwaggerUIBundle({ url: "/openapi.json", dom_id: "#swagger-ui" });
    </script>
</body>
</html>
"""


@app.get("/openapi.json")
def get_openapi_spec():
    with open(SPEC_PATH, encoding="utf-8") as f:
        spec = yaml.safe_load(f)

    return jsonify(spec), 200


@app.get("/docs")
def swagger_ui():
    return Response(SWAGGER_HTML, mimetype="text/html")


@app.get("/v1/tasks")
def list_tasks():
    status = request.args.get("status")
    limit_raw = request.args.get("limit", "20")

    try:
        limit = max(1, min(int(limit_raw), 100))
    except ValueError:
        return jsonify({"error": "validation_error", "message": "limit phai la so nguyen"}), 422

    items = list(TASKS.values())
    if status:
        if status not in VALID_STATUSES:
            return jsonify({"error": "validation_error", "message": "status khong hop le"}), 422

        items = [t for t in items if t["status"] == status]

    return jsonify({"items": items[:limit], "total": len(items)}), 200


@app.post("/v1/tasks")
def create_task():
    body = request.get_json(silent=True) or {}
    title = (body.get("title") or "").strip()
    status = body.get("status", "todo")
    priority = body.get("priority", "medium")

    if not title:
        return jsonify({"error": "validation_error", "message": "title la bat buoc"}), 422

    if status not in VALID_STATUSES or priority not in VALID_PRIORITIES:
        return jsonify({"error": "validation_error", "message": "status hoac priority khong hop le"}), 422

    task_id = str(uuid4())
    task = {
        "id": task_id,
        "title": title,
        "status": status,
        "priority": priority,
        "dueDate": body.get("dueDate"),
        "assigneeId": body.get("assigneeId"),
    }
    TASKS[task_id] = task

    return jsonify(task), 201


@app.get("/v1/tasks/<task_id>")
def get_task(task_id):
    task = TASKS.get(task_id)
    if not task:
        return jsonify({"error": "not_found", "message": "Khong tim thay task"}), 404

    return jsonify(task), 200


@app.patch("/v1/tasks/<task_id>")
def patch_task(task_id):
    task = TASKS.get(task_id)
    if not task:
        return jsonify({"error": "not_found", "message": "Khong tim thay task"}), 404

    body = request.get_json(silent=True) or {}

    if "status" in body and body["status"] not in VALID_STATUSES:
        return jsonify({"error": "validation_error", "message": "status khong hop le"}), 422

    if "priority" in body and body["priority"] not in VALID_PRIORITIES:
        return jsonify({"error": "validation_error", "message": "priority khong hop le"}), 422

    for key in ("title", "status", "priority", "dueDate", "assigneeId"):
        if key in body:
            task[key] = body[key]

    return jsonify(task), 200


@app.delete("/v1/tasks/<task_id>")
def delete_task(task_id):
    if task_id not in TASKS:
        return jsonify({"error": "not_found", "message": "Khong tim thay task"}), 404

    del TASKS[task_id]

    return "", 204


if __name__ == "__main__":
    app.run(debug=True, port=5000)
