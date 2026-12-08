# Practice 4 — Blue-Green Routing

Cùng endpoint `POST /orders` điều hướng giữa `v1` (`200`) và `v2` (`201`) theo 3 tầng ưu tiên:
1. Header `X-Cohort: beta` hoặc `internal` -> `v2`
2. Tài khoản trong allow-list (`acct_42`, `acct_99`) -> `v2`
3. Hash bucket cố định `md5(account_id) % 100 < V2_PERCENT` (mặc định 5%, nâng lên 100% khi rollout hoàn tất)

Response trả header `X-Order-Handler: v1 | v2`.

## Chạy thử

```sh
python3 app.py
curl -i -X POST -H 'Content-Type: application/json' -H 'X-Cohort: beta' -d '{"account_id":"user_1"}' http://localhost:5000/orders
curl -i -X POST -H 'Content-Type: application/json' -d '{"account_id":"acct_42"}' http://localhost:5000/orders
curl -i -X POST -H 'Content-Type: application/json' -d '{"account_id":"acct_normal_1"}' http://localhost:5000/orders
```

## Minh chứng Terminal

![Blue-Green Routing terminal](evidence/blue-green-terminal.png)
