# DESIGN DECISIONS — Các Quyết định Thiết kế Hợp đồng API & Sự kiện

Tài liệu này giải thích lý do kỹ thuật và các đánh đổi (trade-off) đằng sau cấu trúc hợp đồng trong `docs/api/`.

---

## 1. Bảo mật mặc định đóng (Secure-by-Default) với Dual-Security cho dữ liệu công khai
- **Quyết định:** Đặt `security: [{ BearerAuth: [] }]` ở cấp gốc thay vì gắn từng operation, và chỉ nới lỏng có chủ đích bằng `security: []` (health/auth/JWKS) hoặc `security: [{}, { BearerAuth: [] }]` (endpoint `GET` đọc kho văn bản tham chiếu công khai).
- **Lý do:** Tránh rủi ro quên gắn bảo mật khi thêm endpoint mới. Với các endpoint đọc đa chế độ, hành vi phân nhánh rõ ràng theo header `X-Workspace-Id` (bỏ trống → corpus công khai; có giá trị → bắt buộc `401` + kiểm tra thành viên `403`) giúp client công khai và ứng dụng soạn thảo dùng chung một bộ contract mà không cần nhân đôi đường dẫn.

## 2. Thống nhất xác định Workspace qua `X-Workspace-Id` & quyền sở hữu prefix
- **Quyết định:** Chuyển đường dẫn tổng quan kiểm định từ `/api/v1/workspaces/{workspaceId}/audit-summary` sang `/api/v1/analysis/audit-summary` (dùng header `X-Workspace-Id`), giữ đường cũ ở trạng thái `deprecated` trong suốt cửa sổ sunset.
- **Lý do:** Trước đó prefix `/api/v1/workspaces/*` bị phân mảnh quyền sở hữu giữa `identity-workspace-service` và `legal-analysis-service`, làm cấu hình định tuyến tại API Gateway phức tạp và dễ lộ ranh giới dịch vụ. Việc gắn `x-owner-service` trên mọi operation giúp sinh cấu hình routing Gateway và kiểm tra chéo tự động trong CI.

## 3. Saga bất đồng bộ cho tạo/xóa Workspace (`201 PROVISIONING` / `202 DELETING`)
- **Quyết định:** Không gọi đồng bộ sang `drafting-catalog-service` và `knowledge-graph-service` để seed hay xóa dữ liệu trong request HTTP của `identity-workspace-service`. Thay vào đó dùng Saga choreography qua Cloudflare Queues kèm trạng thái `PROVISIONING | READY | DELETING | FAILED` và bản đồ `provisioning[service]`.
- **Lý do:**
  - Seed mẫu hoặc xóa dữ liệu đa dịch vụ có thể tốn thời gian và dễ lỗi cục bộ trên một service; gọi đồng bộ sẽ tạo tight coupling và gây lỗi chuỗi (`500`) khi một D1 database gặp sự cố tạm thời.
  - Trả `202 Accepted` cho `DELETE` phản ánh trung thực bản chất eventual consistency: client biết tài nguyên đang được dọn và sẽ nhận `404` khi toàn bộ `workspace.cleanup_completed` hội tụ.
  - Trạng thái `FAILED` cho phép bù trừ rõ ràng bằng cách gọi lại chính `DELETE /api/v1/workspaces/{id}` (tái sử dụng cùng luồng dọn dẹp idempotent thay vì tạo cơ chế rollback phức tạp riêng).

## 4. Bản sao tham chiếu cục bộ (Local Reference Replica) trong `knowledge-graph-service`
- **Quyết định:** `knowledge-graph-service` lưu bảng tham chiếu tối giản (`document_id`, `provision_id`, `workspace_id`, `status`) trong `GRAPH_DB`, cập nhật bất đồng bộ từ `document.*` và `provision.mutated`. Khi ghi cạnh/quy tắc mới, service chỉ kiểm tra trên bản sao cục bộ và trả `422 unknown-reference` nếu không thấy.
- **Lý do:** Loại bỏ hoàn toàn phụ thuộc đồng bộ ở đường ghi (write path) sang `drafting-catalog-service`, giảm độ trễ ghi và tăng tính sẵn sàng. Đánh đổi là độ trễ đồng bộ nhỏ (vài trăm ms sau khi vừa tạo văn bản mới); đánh đổi này được kiểm soát rõ bằng mã `422 unknown-reference` có thể retry và cơ chế `completeness: PARTIAL` ở `legal-analysis-service` khi gặp tham chiếu đang trong quá trình xóa.

## 5. Chuẩn hóa `AuditRunReport` theo cấu trúc v2 & Chính sách Versioning
- **Quyết định:** Các phiên kiểm định lưu trữ (`POST/GET /api/v1/documents/{id}/audits`) dùng `AuditRunReport` xây trên cấu trúc nhóm theo `by_category` + `summary_metrics` của `LogicAuditReportV2`, bổ sung `audit_run_id`, `created_by` và `trigger` (`MANUAL | EVENT`).
- **Lý do:** Tránh tình trạng endpoint quản lý lịch sử mới lại phụ thuộc vào schema `LogicAuditReportV1` vốn đã bị deprecated. Chính sách Versioning (tăng major cho breaking change, sunset tối thiểu 12 tháng, bắt buộc 3 header `Deprecation`/`Sunset`/`Link`) giúp các client bên ngoài có lộ trình nâng cấp an toàn.

## 6. Mô hình hóa Sparse Fieldsets bằng `anyOf` + `<Resource>Sparse`
- **Quyết định:** Với mọi collection hỗ trợ tham số `fields`, tách thêm schema `<Resource>Sparse` chỉ bắt buộc `id` (và quy ước server luôn trả `id`), sau đó khai báo `data.items: { anyOf: [<Resource>, <Resource>Sparse] }`.
- **Lý do:** Nếu giữ nguyên schema đầy đủ với nhiều trường `required`, mọi response dùng `?fields=id,title` sẽ **fail contract validation** (Newman/Prism/AJV). Giữ `id` bắt buộc vừa bảo đảm tính hợp lệ của contract vừa giúp client cache/keying và giải mã cursor ổn định.

## 7. Refresh Token trong Body & đánh đổi Stateless JWT khi Logout
- **Quyết định:** Chuyển `refresh_token` sang JSON body (`RefreshTokenRequest`) cho `/auth/refresh` và `/auth/logout` thay vì tái sử dụng header `Authorization: Bearer`.
- **Lý do:** Giữ header `Authorization: Bearer` mang duy nhất một ngữ nghĩa xuyên suốt API Gateway là **access token** xác thực bằng JWKS; tránh nhầm lẫn middleware ở Gateway khi người dùng gửi refresh token.
- **Hạn chế chấp nhận được:** Vì `access_token` có bản chất stateless (TTL 15 phút) để Gateway không phải truy vấn `IDENTITY_DB` trên mỗi request, `logout` chỉ thu hồi ngay `refresh_token` chứ không vô hiệu hóa tức thì `access_token` còn hạn. Nếu sau này cần thu hồi tức thì cho tình huống bảo mật cao, có thể bổ sung denylist `jti` ngắn hạn (15 phút) trong Cloudflare KV mà không thay đổi hợp đồng API.

## 8. Lựa chọn Cloudflare Queues thay vì RabbitMQ cho AsyncAPI 3.0
- **Quyết định:** Dùng **Cloudflare Queues** làm hạ tầng hàng đợi sự kiện thay vì RabbitMQ, kết hợp **Transactional Outbox** và **Idempotent Inbox** đặt trực tiếp trong từng Cloudflare D1 database của mỗi service.
- **Lý do:**
  - Đồng nhất 100% hạ tầng serverless với Cloudflare Workers và Cloudflare D1 (không phải tự vận hành/bảo trì broker RabbitMQ riêng khi deploy).
  - **Khác biệt kiến trúc đã xử lý:** Khác với Topic Exchange của RabbitMQ tự fan-out tới nhiều queue, mỗi Cloudflare Queue chỉ gắn với một consumer Worker. Do đó ta áp dụng mô hình **Outbox Dispatcher Fan-out**: producer ghi nguyên tử `(nghiệp vụ + outbox_events)` bằng `DB.batch([...])` trong D1, sau đó dispatcher gửi bản sao envelope tới từng consumer queue đăng ký (`soanluat-identity-events`, `soanluat-drafting-events`, `soanluat-graph-events`, `soanluat-analysis-events`, `soanluat-audit-observability`), mỗi queue có sẵn native DLQ (`<queue>-dlq`, `max_retries: 3`).
  - Mọi consumer kiểm tra bảng `processed_events(event_id PRIMARY KEY)` trong D1 trước khi thực thi để đạt xử lý idempotent dưới ngữ nghĩa giao hàng at-least-once của Cloudflare Queues.

## 9. Tách hợp đồng theo Service, API Nội bộ & Bundle tự động bằng Redocly
- **Quyết định:** Tách `common.yaml` + 5 tệp `services/<service>/openapi.yaml`; đặt 2 endpoint nội bộ (`/internal/v1/documents/{documentId}/snapshot` và `/internal/v1/graph/neighborhood`) với `x-internal: true`; sinh `docs/api/openapi.yaml` bằng `redocly join` + `redocly bundle` (`remove-x-internal: on`).
- **Lý do:**
  - Mỗi nhóm/thành viên sở hữu trọn vẹn hợp đồng service của mình (kể cả internal contract cho `legal-analysis-service` với đặc tả timeout `2000 ms`, retry 2 lần + jitter, circuit breaker) mà không gây xung đột sửa tay trên một file lớn.
  - Quá trình bundle tự động loại bỏ toàn bộ route `x-internal: true`, bảo đảm bằng chứng kỹ thuật rằng API Gateway không bao giờ lộ endpoint nội bộ ra bên ngoài.

## 10. Phạm vi `ingestion-service` (Mục 12)
- **Quyết định:** Không bổ sung `ingestion-service` (`:8085`) và các sự kiện `ingestion.*` trong phiên bản `3.1.0` vì cờ cấu hình `INCLUDE_INGESTION_SERVICE` không được bật (`yes`).
- **Lý do:** Giữ phạm vi hợp đồng gọn, tập trung hoàn toàn vào 4 dịch vụ lõi tất định; khi cần mở rộng nhập tệp PDF/DOCX/TXT, có thể thêm thư mục `docs/api/services/ingestion/openapi.yaml` và chạy lại `build-openapi.sh` mà không ảnh hưởng các dịch vụ hiện có.
