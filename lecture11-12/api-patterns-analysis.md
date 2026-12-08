# Bài tập về nhà Buổi 11–12 — Phân tích API Design Patterns trên Stripe REST API

## 1. API được chọn

**Stripe REST API** (`https://api.stripe.com/v1`) — API thanh toán công khai dành cho developer tích hợp thanh toán, hóa đơn và đăng ký định kỳ.

## 2. Các API Design Patterns Stripe sử dụng

1. **Standard Methods (CRUD chuẩn):**
   - `GET /v1/customers`, `GET /v1/customers/{id}`, `POST /v1/customers`, `DELETE /v1/customers/{id}`.
   - Mọi resource đều dùng danh từ số nhiều và ngữ nghĩa HTTP nhất quán.
2. **Custom Methods cho hành vi nghiệp vụ:**
   - Các thao tác không khớp CRUD thuần được tách thành custom action rõ nghĩa: `POST /v1/payment_intents/{id}/confirm`, `POST /v1/payment_intents/{id}/cancel`, `POST /v1/invoices/{id}/pay`.
3. **Cursor-based Pagination:**
   - Dùng `starting_after=<object_id>`, `ending_before=<object_id>` và `limit` (tối đa 100), trả về `has_more: true|false` giúp duyệt tập dữ liệu lớn ổn định kể cả khi có giao dịch mới chen vào.
4. **Cross References + Partial/Selective Expansion (`expand[]`):**
   - Mặc định các trường liên kết chỉ trả ID tham chiếu (ví dụ `"customer": "cus_123"`). Khi client cần dữ liệu nhúng, gửi `?expand[]=customer` để tránh N+1 request mà vẫn giữ payload gọn.
5. **Request Deduplication với `Idempotency-Key`:**
   - Mọi request ghi (`POST /v1/payment_intents`, `POST /v1/refunds`) hỗ trợ header `Idempotency-Key`. Nếu mạng lỗi và client retry cùng key, Stripe trả lại kết quả cũ thay vì trừ tiền 2 lần.
6. **Event-driven Webhooks + Ký HMAC:**
   - Các trạng thái bất đồng bộ (`payment_intent.succeeded`, `charge.refunded`) được đẩy qua webhook có `id` sự kiện duy nhất (`evt_...`), chữ ký `Stripe-Signature` kèm timestamp chống replay, và cơ chế retry exponential backoff.
7. **Date-based Versioning:**
   - Ngoài prefix `/v1`, Stripe hỗ trợ ghim phiên bản theo ngày qua header `Stripe-Version: 2024-06-20` giúp nâng cấp schema mà không làm gãy client cũ.

## 3. Anti-pattern / điểm thiết kế gây tranh cãi trên Stripe API

1. **Dùng `POST` cho thao tác cập nhật một phần (Partial Update) thay vì `PATCH`:**
   - Stripe dùng `POST /v1/customers/{id}` để cập nhật một phần thông tin khách hàng thay vì `PATCH /v1/customers/{id}` theo chuẩn HTTP hiện đại. Lý do mang tính lịch sử từ 2011, nhưng khiến ngữ nghĩa HTTP không thống nhất (dùng `POST` cho cả tạo mới, cập nhật một phần và custom action).
2. **Nhận body dạng `application/x-www-form-urlencoded` thay vì `application/json`:**
   - Stripe nhận request body bằng form-encoded (`metadata[order_id]=101`, `expand[]=customer`) trong khi response trả về JSON. Điều này gây bất đối xứng giữa request và response, khó diễn tả kiểu dữ liệu rõ ràng (`boolean`, `integer`, `null`) nếu gọi trực tiếp bằng `curl` mà không qua SDK.
