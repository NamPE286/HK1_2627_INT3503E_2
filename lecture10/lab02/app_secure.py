from functools import wraps
import os
import sqlite3

from flask import Flask, g, jsonify, request
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from flask_talisman import Talisman
import jwt

app = Flask(__name__)

# (1) Secrets tu bien moi truong
JWT_SECRET = os.environ["JWT_SECRET"]
DB_PATH = os.environ.get("DATABASE_URL", "items.db").replace("sqlite:///", "")

# (2) Security headers (bat force_https=True tren production co TLS)
FORCE_HTTPS = os.getenv("FORCE_HTTPS", "true").lower() == "true"
Talisman(
    app,
    force_https=FORCE_HTTPS,
    strict_transport_security=True,
    content_security_policy={"default-src": "'none'"},
)
app.config["DEBUG"] = False


def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, owner TEXT NOT NULL)"
        )
        conn.commit()


# (3) Rate-limit theo user da verify JWT hoac IP
def client_key():
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        try:
            claims = jwt.decode(
                auth[7:],
                JWT_SECRET,
                algorithms=["HS256"],
                options={"require": ["sub", "exp"]},
            )
            return "u:" + claims["sub"]
        except (jwt.PyJWTError, KeyError):
            pass

    return "ip:" + get_remote_address()


limiter = Limiter(
    client_key,
    app=app,
    storage_uri=os.getenv("RATELIMIT_STORAGE_URI", "memory://"),
)


# (4) Decorator kiem tra JWT
def jwt_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        auth = request.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return jsonify(err="missing token"), 401

        try:
            g.user = jwt.decode(
                auth[7:],
                JWT_SECRET,
                algorithms=["HS256"],
                options={"require": ["sub", "exp"]},
            )
        except jwt.PyJWTError:
            return jsonify(err="invalid token"), 401

        return fn(*args, **kwargs)

    return wrapper


@app.post("/items")
@limiter.limit("10/minute")
@jwt_required
def create_item():
    body = request.get_json(silent=True)
    name = body.get("name") if isinstance(body, dict) else None

    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 64:
        return jsonify(err="invalid name"), 400

    clean_name = name.strip()
    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.execute(
            "INSERT INTO items (name, owner) VALUES (?, ?)",
            (clean_name, g.user["sub"]),
        )
        item_id = cur.lastrowid
        conn.commit()

    return jsonify({"id": item_id, "name": clean_name, "owner": g.user["sub"]}), 201


@app.get("/items")
@jwt_required
def list_items():
    with sqlite3.connect(DB_PATH) as conn:
        rows = conn.execute(
            "SELECT id, name, owner FROM items WHERE owner = ? ORDER BY id",
            (g.user["sub"],),
        ).fetchall()

    items = [{"id": r[0], "name": r[1], "owner": r[2]} for r in rows]

    return jsonify({"items": items}), 200


init_db()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000)
