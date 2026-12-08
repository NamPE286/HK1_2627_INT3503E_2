from flask import Flask, jsonify, request
from gateway import dispatch

app = Flask(__name__)


@app.post("/orders")
def create_order():
    body = request.get_json(silent=True) or {}
    which, result = dispatch(body)

    response = jsonify(result)
    response.headers["X-Order-Handler"] = which
    status_code = 201 if which == "v2" else 200

    return response, status_code


if __name__ == "__main__":
    app.run(port=5000)
