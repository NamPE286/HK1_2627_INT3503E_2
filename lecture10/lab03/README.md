# Lab 3 — RED Metrics với Prometheus & Grafana

Flask API tích hợp `prometheus_flask_exporter` xuất metrics chuẩn tại `/metrics`, kèm cấu hình scrape `prometheus.yml`, alert rule `rules/alert.yml` và `docker-compose.yml` chạy Flask + Prometheus + Grafana.

## Chạy local

```sh
pip install -r requirements.txt
python3 app.py
curl -X POST http://localhost:8000/orders -H "Content-Type: application/json" -d '{"item":"Clean Code"}'
curl http://localhost:8000/metrics
```

Hoặc chạy đủ stack với Docker Compose:

```sh
docker compose up -d
```

## 4 panel RED trên Grafana (PromQL)

- **Rate (req/s):** `sum(rate(flask_http_request_total[5m]))`
- **Error % (5xx):** `100 * sum(rate(flask_http_request_total{status=~"5.."}[5m])) / sum(rate(flask_http_request_total[5m]))`
- **Duration p95 (s):** `histogram_quantile(0.95, sum by (le) (rate(flask_http_request_duration_seconds_bucket[5m])))`
- **Request count theo status:** `sum by (status) (increase(flask_http_request_total[5m]))`

## SLI / SLO đề xuất

- **SLI Availability:** tỉ lệ request trả status không phải `5xx` -> **SLO >= 99.5%** (error budget 0.5% / 30 ngày).
- **SLI Latency:** p95 duration của `flask_http_request_duration_seconds_bucket` -> **SLO < 300ms** (cảnh báo `ApiP95High` khi > 1s liên tục 5 phút).

## Minh chứng Terminal

![RED metrics /metrics](evidence/metrics-terminal.png)
