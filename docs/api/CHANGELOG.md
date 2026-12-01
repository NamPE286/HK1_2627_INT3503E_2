# CHANGELOG — Hợp đồng API Soạn Luật Studio (`v3.0.0` → `v3.1.0`)

Tài liệu này liệt kê đầy đủ các thay đổi theo hướng **contract-first** trong thư mục `docs/api/` (đánh số theo 11 hạng mục rà soát hợp đồng). Toàn bộ 53 `operationId` cũ đều được giữ nguyên; các thay đổi phá vỡ tương thích chỉ thực hiện qua cơ chế deprecation (`Deprecation`, `Sunset`, `Link`).

---

## 1. Bảo mật các endpoint đọc
- Đặt `security: [{ BearerAuth: [] }]` ở cấp gốc của đặc tả để mặc định mọi endpoint đều yêu cầu xác thực.
- Ghi đè `security: []` tường minh cho 7 endpoint công khai/không dùng access token: `/healthz`, `/ready`, `/.well-known/jwks.json`, `/api/v1/auth/register`, `/api/v1/auth/login`, `/api/v1/auth/refresh`, `/api/v1/auth/logout`.
- Đặt bảo mật kép `security: [{}, { BearerAuth: [] }]` cho toàn bộ 15 endpoint `GET` đọc kho luật công khai (`documents`, `provisions`, `graph`, `relations`, `violations`, `rules`, `history`, `audit` v1/v2, `impact`), đồng thời ghi rõ quy tắc trong `description`: không gửi `X-Workspace-Id` → đọc corpus công khai mặc định; có gửi `X-Workspace-Id` → bắt buộc Bearer JWT hợp lệ (`401`) và thuộc thành viên Workspace (`403`).
- Bổ sung phản hồi `401 Unauthorized` (`application/problem+json`) cho tất cả các operation có thể yêu cầu xác thực.

## 2. Thống nhất định tuyến và ngữ cảnh Workspace
- Chuẩn hóa quy tắc: mọi dịch vụ ngoài `identity-workspace-service` đều xác định Workspace qua header `X-Workspace-Id`.
- Thêm endpoint chuẩn hóa mới `GET /api/v1/analysis/audit-summary` (`operationId: analysis.getWorkspaceAuditSummaryV2`, bắt buộc header `X-Workspace-Id`, `x-owner-service: legal-analysis-service`).
- Đánh dấu `GET /api/v1/workspaces/{workspaceId}/audit-summary` là `deprecated: true` kèm các response header `Deprecation`, `Sunset` và `Link` trỏ sang `/api/v1/analysis/audit-summary`.
- Gắn extension `x-owner-service` cho **mọi operation** và bổ sung bảng định tuyến API Gateway (path prefix → service sở hữu) vào `info.description`.

## 3. Saga tạo và xóa Workspace
- Bổ sung enum `WorkspaceStatus` (`PROVISIONING | READY | DELETING | FAILED`) và trường `provisioning` (`Record<service, PENDING | DONE | FAILED>`) vào schema `Workspace` (và `WorkspaceSparse`).
- Cập nhật ngữ nghĩa `POST /api/v1/workspaces`: `seed_sample=true` trả `201 Created` với `status: PROVISIONING`; `seed_sample=false` trả `201 Created` với `status: READY`.
- Chuyển `DELETE /api/v1/workspaces/{workspaceId}` từ `204` sang **`202 Accepted`** trả về đối tượng `Workspace` với `status: DELETING`; `GET /api/v1/workspaces/{workspaceId}` chỉ trả `404` sau khi mọi service con hoàn tất dọn dữ liệu (`workspace.cleanup_completed`).
- Mô tả rõ luồng bù trừ (compensation): khi bất kỳ service nào seed lỗi → Workspace chuyển sang `FAILED`, cho phép chủ sở hữu/admin gọi lại `DELETE` để dọn sạch trạng thái dở dang trên toàn hệ thống.

## 4. Quyền sở hữu dữ liệu giữa dịch vụ
- Bổ sung đặc tả mô hình **bản sao tham chiếu cục bộ (local reference replica)** (`document_id`, `provision_id`, `workspace_id`, `status`) trong `GRAPH_DB` của `knowledge-graph-service`, đồng bộ bất đồng bộ qua sự kiện Cloudflare Queues (`document.*`, `provision.mutated`); cấm gọi đồng bộ sang `drafting-catalog-service` khi ghi.
- Bổ sung phản hồi `422 Unprocessable Entity` (problem type `https://api.soanluat.local/problems/unknown-reference`) cho 5 operation ghi: `graph.upsertDocumentRelation`, `graph.upsertProvisionRelation`, `graph.upsertSanctionEdge`, `graph.createViolationRule`, `graph.createViolation` (bổ sung trường tùy chọn `source_document_id`).
- Làm rõ hành vi khi `document.deleted` phát sinh: `knowledge-graph-service` tự xóa cạnh/quy tắc liên quan, còn `legal-analysis-service` xử lý tham chiếu thiếu bằng `completeness: PARTIAL` thay vì lỗi `500`.

## 5. Versioning nhất quán
- Tạo schema mới `AuditRunReport` kế thừa đầy đủ cấu trúc nhóm của `LogicAuditReportV2` + bổ sung các trường bắt buộc `audit_run_id`, `created_by` (nullable cho `EVENT`), và `trigger` (`MANUAL | EVENT`).
- Cập nhật `POST /api/v1/documents/{documentId}/audits`, `GET /api/v1/documents/{documentId}/audits`, và `AuditRunListResponse` sử dụng `AuditRunReport` thay cho `LogicAuditReportV1`.
- Bổ sung mục **Versioning Policy** trong `info.description` quy định tiêu chí tăng major version, cửa sổ sunset tối thiểu 12 tháng (365 ngày) và bộ header deprecation bắt buộc.

## 6. Sparse fieldsets không phá vỡ schema
- Bổ sung 4 schema projection `<Resource>Sparse` (`WorkspaceSparse`, `DocumentV1Sparse`, `ProvisionSparse`, `TrafficViolationSparse`) chỉ bắt buộc trường `id`, mọi thuộc tính khác tùy chọn.
- Cập nhật `data.items` trong `WorkspaceListResponse`, `DocumentListResponse`, `ProvisionListResponse`, `ViolationListResponse` thành `anyOf: [<Resource>, <Resource>Sparse]`.
- Ghi rõ trong `FieldsParam`: `id` luôn được trả về kể cả khi client không liệt kê `id` trong `fields`.

## 7. Idempotency, Correlation ID và lỗi chung toàn cục
- Bổ sung `IdempotencyKeyHeader` cùng mã lỗi `409 Conflict` cho 5 operation: `identity.register`, `drafting.createProvision`, `drafting.createDocumentRevision`, `graph.createViolation`, `graph.createViolationRule` (đảm bảo 100% operation có `Idempotency-Key` đều khai báo `409`).
- Tạo parameter `CorrelationIdHeader` (`X-Correlation-Id`, tùy chọn) gắn ở cấp path cho **toàn bộ path**; bổ sung response header `X-Correlation-Id` cho **mọi phản hồi `2xx`** và giữ nguyên `ProblemDetails.correlation_id`.
- Bổ sung phản hồi `429 Too Many Requests` và `500 Internal Server Error` (`application/problem+json`) cho **mọi operation** để phản ánh chính sách rate-limit và xử lý lỗi toàn cục tại API Gateway.

## 8. Chuẩn hóa luồng Refresh Token & Logout
- Chuyển `POST /api/v1/auth/refresh` và `POST /api/v1/auth/logout` sang nhận `RefreshTokenRequest { refresh_token }` trong JSON request body; gỡ `BearerAuth` (`security: []`).
- Giữ nguyên ngữ nghĩa lỗi: refresh token sai/hết hạn/đã thu hồi → `401`; gửi access token vào `refresh_token` → `422`.
- Ghi chú rõ giới hạn của stateless JWT: `access_token` có TTL 15 phút nên `logout` chỉ thu hồi `refresh_token`, không vô hiệu hóa tức thì `access_token` đã cấp.

## 9. Loại bỏ các schema mơ hồ & siết ràng buộc số học
- Thay `semantic_diff: { type: object }` trong `ViolationHistoryResponse` bằng schema định kiểu chặt `SanctionSemanticDiff` (`fine_min_before/after`, `fine_max_before/after`, `points_before/after`, `delta_percent`, `added_effects[]`, `removed_effects[]`).
- Bổ sung `minimum`, `maximum` và `description` rõ ràng cho tất cả các trường số còn thiếu across toàn bộ schema.
- Khai báo rõ ràng buộc `fine_min <= fine_max` trên `Sanction` và `CreateViolationRuleRequest`, vi phạm trả `422` với problem type `https://api.soanluat.local/problems/inconsistent-sanction`.

## 10. Đặc tả AsyncAPI 3.0 trên hạ tầng Cloudflare Queues
- Tạo mới [asyncapi.yaml](asyncapi.yaml) (AsyncAPI `3.0.0`) mô tả kiến trúc bất đồng bộ trên **Cloudflare Queues** (mỗi consumer service có hàng đợi riêng `soanluat-<service>-events` kèm native Dead-Letter Queue `<queue>-dlq`, `max_retries: 3`).
- Định nghĩa envelope thống nhất (`event_id` UUIDv7, `event_type`, `event_version`, `occurred_at`, `correlation_id`, `workspace_id`, `producer`, `data`) và đầy đủ **11 kênh sự kiện**: `workspace.created`, `workspace.deleted`, `workspace.seed_completed`, `workspace.cleanup_completed`, `document.created`, `document.updated`, `document.deleted`, `provision.mutated`, `graph.relation_changed`, `sanction.changed`, `audit.completed`.
- Ghi rõ cơ chế **Transactional Outbox** trên Cloudflare D1 phía producer, bảng **Inbox (`processed_events`)** chống trùng theo `event_id` phía consumer, và bảo đảm giao hàng **at-least-once**.

## 11. Tách hợp đồng theo từng dịch vụ & Bundle tự động bằng Redocly
- Tạo [common.yaml](common.yaml) chứa toàn bộ thành phần dùng chung (`ProblemDetails`, `PaginationMeta`, `PaginationLinks`, headers, parameters, responses, enums).
- Tách hợp đồng thành 5 tệp độc lập trong `docs/api/services/<service>/openapi.yaml` (`gateway-system`, `identity-workspace`, `drafting-catalog`, `knowledge-graph`, `legal-analysis`), tham chiếu `$ref` về `common.yaml`.
- Bổ sung 2 API nội bộ (`x-internal: true`, gateway không định tuyến) kèm hợp đồng resilience (timeout `2000 ms`, retry 2 lần với backoff + jitter, circuit breaker):
  - `drafting-catalog-service`: `GET /internal/v1/documents/{documentId}/snapshot`
  - `knowledge-graph-service`: `GET /internal/v1/graph/neighborhood?document_id&max_depth`
- Thiết lập [redocly.yaml](redocly.yaml) (`decorators.remove-x-internal: on`) và script [build-openapi.sh](build-openapi.sh) dùng `redocly join` + `redocly bundle` để sinh tự động [openapi.yaml](openapi.yaml) mà không sửa tay.
