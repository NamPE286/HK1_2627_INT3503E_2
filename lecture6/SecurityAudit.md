# Security Audit — Social Network Auth & Posts API

Danh sách 6 điểm rủi ro có thể làm lộ dữ liệu hoặc bị lạm dụng trên 3 endpoint `POST /auth/login`, `POST /auth/refresh`, `GET /posts/{id}` và cách khắc phục:

1. **Broken Object Level Authorization (BOLA / OWASP API1) ở `GET /posts/{id}`**
   - *Rủi ro:* User A đoán hoặc lặp `id` bài viết ở chế độ `private` của User B nếu server chỉ kiểm tra `jwt_required` mà không kiểm tra `post.author_id == current_user_id`.
   - *Khắc phục:* Kiểm tra ownership (hoặc role `admin`) ở server trước khi trả bài viết; trả `403` hoặc `404` nhất quán để tránh lộ sự tồn tại của bài viết private.

2. **Brute-force & Credential Stuffing ở `POST /auth/login`**
   - *Rủi ro:* Kẻ tấn công gửi hàng nghìn request thử mật khẩu nếu không giới hạn tốc độ hoặc trả thông báo phân biệt `"email không tồn tại"` vs `"sai mật khẩu"` (account enumeration).
   - *Khắc phục:* Áp rate-limit theo IP + email (trả `429`), hash mật khẩu bằng Argon2id/bcrypt, và luôn trả thông báo lỗi chung `401 invalid credentials`.

3. **Lỗ hổng xác minh chữ ký JWT (`alg=none` hoặc thuật toán yếu)**
   - *Rủi ro:* Nếu server không whitelist thuật toán khi decode JWT, attacker có thể giả mạo token với `alg: none` hoặc nhầm khóa công khai RS256 thành khóa HMAC HS256.
   - *Khắc phục:* Luôn whitelist thuật toán rõ ràng (`algorithms=["HS256"]` hoặc `["RS256"]`), bắt buộc kiểm tra `exp`, `sub`, `iss` và lưu `JWT_SECRET` qua biến môi trường.

4. **Lộ hoặc tái sử dụng Refresh Token ở `POST /auth/refresh`**
   - *Rủi ro:* Nếu refresh token bị đánh cắp mà không rotate/revoke, attacker có thể tiếp tục sinh access token mới đến khi hết hạn (7 ngày).
   - *Khắc phục:* Áp dụng refresh token rotation (đổi mới token mỗi lần refresh, thu hồi `jti` cũ ngay lập tức) và phát hiện reuse để thu hồi toàn bộ phiên.

5. **Lộ token qua URL, server logs hoặc lưu không an toàn trên client**
   - *Rủi ro:* Truyền token trong query string (`/posts/1?token=...`) khiến token lọt vào browser history, proxy log, Referer header; hoặc in nguyên header `Authorization` ra log backend.
   - *Khắc phục:* Chỉ nhận token qua header `Authorization: Bearer ...` (hoặc cookie `HttpOnly; Secure; SameSite=Strict`), lọc/che trường `Authorization` và `password` trong mọi log.

6. **Trả thừa trường nhạy cảm (Excessive Data Exposure) ở response `GET /posts/{id}`**
   - *Rủi ro:* Serialize trực tiếp object từ database làm lộ `email`, `password_hash`, `internal_flags` của tác giả bài viết.
   - *Khắc phục:* Dùng schema/serializer tường minh chỉ trả đúng các trường công khai (`id`, `author_id`, `content`, `visibility`, `created_at`).
