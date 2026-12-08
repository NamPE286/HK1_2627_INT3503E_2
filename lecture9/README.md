# Lec 9 — URI Path Versioning

Hai Flask Blueprint dùng chung dữ liệu. V1 trả `full_name`. V2 trả `first_name` và `last_name`. ID không tồn tại trả HTTP 404.

Chạy từ thư mục `lecture9`:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python app.py
```

Mở terminal khác để thử:

```sh
curl -sS -w 'HTTP %{http_code}\n' localhost:5000/api/v1/users/1
curl -sS -w 'HTTP %{http_code}\n' localhost:5000/api/v2/users/1
curl -sS -w 'HTTP %{http_code}\n' localhost:5000/api/v2/users/99
```

![Kết quả kiểm tra API v1, v2 và ID không tồn tại](evidence/api-terminal.png)

## Các bài thực hành còn lại của Lecture 9

- [Practice 2: Header Versioning với `@api_version`](practice2/README.md)
- [Practice 3: Sunset Middleware theo RFC 8594](practice3/README.md)
- [Practice 4: Blue-Green Routing theo cohort & bucket](practice4/README.md)

