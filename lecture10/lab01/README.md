# Lab 1 — CI/CD cho Flask API

Flask API có `/healthz` (liveness) và `/readyz` (readiness), đóng gói bằng `Dockerfile` multi-stage non-root với Gunicorn, và workflow GitHub Actions (`.github/workflows/ci.yml`) chạy `test -> publish (tag git SHA) -> deploy` kèm `deploy.sh` kiểm tra health & rollback.

## Chạy local

```sh
pip install -r requirements.txt
pytest -v
gunicorn -b 127.0.0.1:8000 app:app
curl http://127.0.0.1:8000/healthz
curl http://127.0.0.1:8000/readyz
```

## Minh chứng Terminal

![pytest và gunicorn healthz](evidence/ci-terminal.png)
