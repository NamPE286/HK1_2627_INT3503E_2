# Lab 2 — 4 lớp bảo vệ cho Flask API

Triển khai `app_secure.py` với 4 lớp bảo vệ theo thứ tự `@limiter.limit` -> `@jwt_required` -> handler:
1. Secrets nạp từ biến môi trường (`JWT_SECRET`, `DATABASE_URL`), không hard-code trong code.
2. Security headers qua `Flask-Talisman` (`CSP`, `HSTS`, `X-Frame-Options`, `X-Content-Type-Options`) và `DEBUG = False`.
3. Rate limiting `10/minute` theo user đã verify JWT (`u:<sub>`) hoặc IP (`ip:<addr>`).
4. Xác thực JWT (`HS256`, bắt buộc `sub`, `exp`) + validate input `name` (1..64 ký tự) + parameterized SQL với SQLite.

## Chạy local

```sh
pip install -r requirements.txt
export JWT_SECRET="replace-with-your-secret-32-chars"
export DATABASE_URL="sqlite:///items.db"
export FORCE_HTTPS="false"
python3 app_secure.py
```

Tạo JWT test bằng `python3 make_token.py sv01` và test bằng `curl`:
- Thiếu/sai JWT -> `401`
- `name` rỗng -> `400`
- Hợp lệ -> `201`
- Gọi quá 10 lần/phút -> `429`

## Minh chứng Terminal

![4 lớp bảo vệ Flask API](evidence/security-terminal.png)
