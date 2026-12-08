from app import app


def test_healthz():
    client = app.test_client()
    res = client.get("/healthz")

    assert res.status_code == 200
    assert res.get_json()["status"] == "ok"


def test_readyz():
    client = app.test_client()
    res = client.get("/readyz")

    assert res.status_code == 200
    assert res.get_json()["status"] == "ready"


def test_create_and_list_items():
    client = app.test_client()

    bad = client.post("/api/items", json={})
    assert bad.status_code == 400

    created = client.post("/api/items", json={"name": "pen"})
    assert created.status_code == 201
    assert created.get_json()["name"] == "pen"

    listed = client.get("/api/items")
    assert listed.status_code == 200
    names = [item["name"] for item in listed.get_json()["items"]]
    assert "pen" in names
