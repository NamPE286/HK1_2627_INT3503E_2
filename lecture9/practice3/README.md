# Practice 3 — Sunset Middleware (`@deprecate_at`)

Decorator `@deprecate_at(sunset_date, replacement=...)` theo RFC 8594:
- Trước ngày sunset (`/api/v1/users/1`): trả `200`, kèm header `Sunset`, `Deprecation: true`, `Link: </api/v2/users>; rel="successor-version"`, đồng thời log cảnh báo phía server.
- Sau ngày sunset (`/api/v0/users/1`): trả `410 Gone` kèm hướng dẫn `use_instead`.

## Chạy thử

```sh
python3 app.py
curl -i http://localhost:5000/api/v1/users/1
curl -i http://localhost:5000/api/v0/users/1
```

## Minh chứng Terminal

![Sunset Middleware terminal](evidence/sunset-terminal.png)
