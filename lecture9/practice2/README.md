# Practice 2 — Header Versioning (`@api_version`)

Cùng endpoint `GET /users/<id>` cho nhiều phiên bản qua header `X-API-Version` (`1`, `2`, `2024-06-20`). Mặc định là `2`; version không hỗ trợ trả `400`. Response gắn header `X-API-Version-Served`.

## Chạy thử

```sh
python3 app.py
curl -i http://localhost:5000/users/1
curl -i -H 'X-API-Version: 1' http://localhost:5000/users/1
curl -i -H 'X-API-Version: 2024-06-20' http://localhost:5000/users/1
curl -i -H 'X-API-Version: 99' http://localhost:5000/users/1
```

## Minh chứng Terminal

![Header Versioning terminal](evidence/header-versioning-terminal.png)
