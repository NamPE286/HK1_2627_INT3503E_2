# Hands-on & Demo — Payment Webhook (Retry, HMAC & Deduplication)

## Trả lời 3 câu hỏi thiết kế (Slide 33)

### (a) Payload JSON của sự kiện `payment.paid`

```json
{
    "event_id": "evt_pay_001",
    "type": "payment.paid",
    "created_at": "2026-12-08T12:00:00+00:00",
    "data": {
        "payment_id": "pay_9001",
        "order_id": "ord_101",
        "amount": 250000,
        "currency": "VND",
        "status": "paid"
    }
}
```

Trường quan trọng nhất là `event_id` duy nhất gắn với **sự kiện** (không đổi giữa các lần retry).

### (b) Merchant sập lần đầu & nhận trùng sự kiện

- Khi merchant trả `5xx` hoặc timeout ở lần gửi đầu, cổng thanh toán (sender) **retry với exponential backoff** (`0.5s -> 1s -> 2s...`) và giữ nguyên `event_id`.
- Vì webhook theo cơ chế **at-least-once**, merchant có thể nhận cùng sự kiện nhiều lần. Nếu không xử lý trùng, doanh thu sẽ bị cộng 2 lần. Merchant lưu `event_id` đã xử lý; nếu gặp lại thì trả `200` (`duplicate_ignored`) mà không chạy lại nghiệp vụ cộng tiền.

### (c) Xác thực header & cơ chế bỏ qua sự kiện đã xử lý

- **Xác thực:** Sender ký raw JSON body bằng HMAC-SHA256 với `WEBHOOK_SECRET` và gửi qua header `X-Webhook-Signature: sha256=<hex>`. Receiver tự tính lại chữ ký và so sánh bằng `hmac.compare_digest`; sai chữ ký trả `401`.
- **Chống trùng:** Lưu tập `event_id` đã xử lý (trong bài demo dùng `PROCESSED_EVENTS` trong bộ nhớ; thực tế lưu bảng DB có `UNIQUE(event_id)`).

## Chạy demo

```sh
pip install -r requirements.txt
export WEBHOOK_SECRET="demo-webhook-secret-key"

# Terminal 1: chay merchant receiver
python3 receiver.py

# Terminal 2: chay payment gateway sender
python3 sender.py
```

## Minh chứng Terminal

![Demo webhook retry, deduplication và HMAC](evidence/webhook-terminal.png)
