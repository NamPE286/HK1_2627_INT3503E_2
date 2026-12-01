# Instruction Chuyển Giao Cho Agent Làm Slide — Báo Cáo Tuần 13 (Implementation Review)

> **Hướng dẫn sử dụng:** Copy toàn bộ nội dung dưới đây dán cho Agent chuyên làm slide (Google Slides / PowerPoint / Marp / Reveal.js / Canva). Mọi số liệu, URL và bằng chứng bên dưới đều là **kết quả thật 100%** vừa chạy và deploy thành công trên Cloudflare Workers + 4 Cloudflare D1 databases.

---

## Prompt / Instruction cho Slide Agent

Bạn hãy thiết kế một bộ slide thuyết trình **chuyên nghiệp, gọn gàng, tối giản chữ, tập trung vào Demo trực tiếp** cho buổi **Review Tuần 13 — Triển khai API Cốt lõi (Implementation Review)** của dự án **Soạn Luật Studio (SOA Edition)**.

### Ràng buộc bắt buộc
- **Số lượng slide:** Đúng **6 slide** (nằm trong yêu cầu 5–7 slide của đề bài; phần trọng tâm là demo trực tiếp trên Swagger/Postman).
- **Ngôn ngữ:** Tiếng Việt (giữ nguyên thuật ngữ kỹ thuật tiếng Anh: OpenAPI 3.1, JWT RS256, JWKS, RBAC, RFC 9457, ETag, Saga, Cloudflare D1, Newman).
- **Phong cách hình ảnh:** Tông màu kỹ thuật sạch sẽ — nền sáng (`#F8FAFC` / trắng), màu nhấn xanh dương đậm (`#1D4ED8`), xanh lá trạng thái PASS (`#16A34A`), đỏ/cam cho lỗi RFC 9457 (`#DC2626`). Font sans-serif hiện đại (`Inter` hoặc `Segoe UI`). Không nhồi nhét đoạn văn dài; ưu tiên sơ đồ, bảng ngắn, thẻ KPI và code/HTTP badge.
- **Không nhắc tới mã học phần** nếu không cần thiết; giữ ngữ cảnh chuyên nghiệp cấp dự án kỹ thuật.

---

### Dàn ý chi tiết từng Slide (6 Slides)

#### Slide 1 — Trang bìa (Title Slide)
- **Tiêu đề chính:** Soạn Luật Studio — Triển khai API Cốt lõi (Tuần 13)
- **Phụ đề:** Kiến trúc Hướng dịch vụ (SOA) trên Cloudflare Workers &amp; 4 Cơ sở dữ liệu Cloudflare D1 Độc lập
- **Thông tin hiển thị gọn ở chân slide:**
  - Live API: `https://soan-luat-soa-backend.nampe.workers.dev`
  - Live Swagger UI: `https://soan-luat-soa-backend.nampe.workers.dev/docs`
  - Repo: `github.com/NamPE286/HK1_2627_INT3503E_2` (5 nhánh linear · 5 thành viên)
  - Trạng thái mốc Tuần 13: **~80% MVP hoàn thành · 23/23 Newman E2E Pass**

#### Slide 2 — Tiếp thu góp ý Tuần 12 &amp; Nâng cấp Contract-First (`v3.0 → v3.1`)
- **Bố cục:** 2 cột — Trái: *Các chỉnh sửa hợp đồng chính*; Phải: *Tác động kiến trúc &amp; quản trị*.
- **Nội dung ngắn gọn:**
  - Bảo toàn **53/53 `operationId`** cũ; thêm route chuẩn `GET /api/v1/analysis/audit-summary` và deprecate route cũ bằng header `Deprecation` / `Sunset` / `Link`.
  - Tách `docs/api/common.yaml` + **5 tệp `services/*/openapi.yaml`** (có 2 route `/internal/v1/*` đánh dấu `x-internal: true`) → bundle tự động bằng **Redocly** ra `docs/api/openapi.yaml` (0 route nội bộ bị lộ).
  - Bổ sung **AsyncAPI 3.0** (`docs/api/asyncapi.yaml`) với **11 kênh sự kiện** trên **Cloudflare Queues** + D1 Outbox/Inbox.
  - Chuẩn hóa **Workspace Saga** (`201 PROVISIONING → READY`, `DELETE 202 DELETING`), **Local Reference Replica** (`422 unknown-reference`), **Body Refresh Token**, **Sparse Fieldsets (`<X>Sparse`)**, và **`X-Correlation-Id` + RFC 9457** toàn cục.
- **Thẻ kiểm định góc dưới:** `Spectral: 0 errors/warnings` · `Redocly: Valid` · `AsyncAPI 3.0: Valid`

#### Slide 3 — Kiến trúc Backend &amp; Database-per-Service trên Cloudflare D1
- **Bố cục:** Sơ đồ kiến trúc (trái 60%) + bảng 4 DB Cloudflare D1 thật (phải 40%).
- **Sơ đồ cần vẽ:**
  - `Swagger UI / Postman / Newman` → `API Gateway (Elysia on Cloudflare Workers)` → 4 Domain Services:
    1. `identity-workspace` → **`IDENTITY_DB`** (`18bc83d6-...`)
    2. `drafting-catalog` → **`DRAFTING_DB`** (`b3bda928-...`)
    3. `knowledge-graph` → **`GRAPH_DB`** (`bf68918b-...`)
    4. `legal-analysis` → **`ANALYSIS_DB`** (`d7a7fa4a-...`)
- **Điểm nhấn kỹ thuật (3 bullet ngắn):**
  - **Zero cross-DB SQL JOIN:** Mỗi miền sở hữu migration và binding Cloudflare D1 riêng biệt trên vùng APAC.
  - **Dữ liệu mẫu thực tế:** 5 văn bản luật giao thông đường bộ (NĐ 100/2019, NĐ 123/2021, NĐ 168/2024, TT 73/2024, Dự thảo 01/2026) + hành vi "Vượt đèn đỏ" tách 2 `RuleLineage` (Ô tô / Xe máy).
  - **Lõi nghiệp vụ 100% tất định:** Tái sử dụng bộ **16 quy tắc soát logic** &amp; **BFS tác động dây chuyền 1–5 tầng** (không phụ thuộc LLM).

#### Slide 4 — Xác thực, Phân quyền &amp; Tiêu chuẩn Chất lượng API
- **Bố cục:** 3 thẻ dọc (Cards):
  1. **Stateless JWT RS256 + JWKS:**
     - Access Token `15m`, Refresh Token `7d` (rotation lưu hash SHA-256, truyền trong JSON body).
     - Public key tại `/.well-known/jwks.json`; mật khẩu băm `PBKDF2-SHA256` (100.000 vòng).
     - **0 secret trong Git:** Toàn bộ khóa lưu bằng `wrangler secret put`.
  2. **RBAC + Cô lập Workspace:**
     - Vai trò `ADMIN` / `DRAFTER` / `VIEWER` + thành viên Workspace.
     - Dual-security: bỏ `X-Workspace-Id` đọc kho công khai; truyền `X-Workspace-Id` bắt buộc `401` + kiểm tra thành viên `403`.
  3. **Chuẩn REST &amp; Xử lý lỗi RFC 9457:**
     - Mọi lỗi `4xx`/`5xx` trả `application/problem+json` kèm `correlation_id`.
     - Đầy đủ `Idempotency-Key` (`409`), `ETag`/`If-Match` (`304`/`412`), HMAC Signed Cursor (`400` khi lệch ngữ cảnh), v1 vs v2.

#### Slide 5 — Kịch bản Live Demo Trực tiếp (Trọng tâm buổi Review)
- **Bố cục:** Dòng chảy 5 bước ngang (Stepper/Timeline) để nhóm vừa chiếu slide vừa bấm trực tiếp trên **Swagger UI (`/docs`)** &amp; **Postman**:
  1. **Kiểm tra hạ tầng &amp; Đăng nhập:** `GET /ready` (4 D1 `ok`) → `POST /api/v1/auth/login` lấy JWT RS256.
  2. **Tạo Workspace &amp; Soạn thảo có lỗi:** `POST /api/v1/workspaces` (`seed_sample: true` → `201`) → `GET /api/v2/documents/{draftId}` (`lifecycle` + `provision_tree`) → `POST /provisions` tiêm lỗi phạt ngược khung &amp; dẫn chiếu `Điều 99`.
  3. **Soát Logic &amp; Tác động dây chuyền:** `GET /api/v2/documents/{draftId}/audit` (bắt lỗi `FAIL`) → `GET /api/v1/documents/{draftId}/impact?max_depth=3` (lan truyền **Dự thảo 01/2026 → NĐ 168/2024 → TT 73/2024**).
  4. **Truy vấn lịch sử `as-of`:** `GET /api/v1/violations/{id}/rules?as_of=2022-06-01` (`4–6 triệu`, `NOT_APPLICABLE`) vs `as_of=2025-06-01` (`18–20 triệu`, `APPLIES`, trừ `4` điểm GPLX).
  5. **Demo Negative Cases (RFC 9457):** Gọi `/admin/stats` bằng quyền `DRAFTER` (`403`), gọi `/auth/me` không token (`401`), gửi `If-Match` cũ (`412`), và nối cạnh tới tài liệu không tồn tại (`422 unknown-reference`).

#### Slide 6 — Kết quả Kiểm thử Tự động, Phân công 5 Nhánh &amp; Kế hoạch Tuần 14
- **Bố cục:** Phần trên là 4 hộp KPI bằng chứng thật; phần dưới chia 2 cột (Trái: Bảng 5 nhánh linear cho 5 thành viên; Phải: Kế hoạch Tuần 14).
- **4 Hộp KPI nổi bật:**
  - **23 / 23** Newman Live Requests trên Cloudflare (**44/44 assertions pass**, avg `299 ms`)
  - **75 / 75** `bun test` Assertions trên 4 D1 tách biệt (`236 ms`)
  - **0 Lỗi** Spectral + Redocly + AsyncAPI 3.0 + `tsc --noEmit`
  - **100% Linear** Git History trên 5 nhánh (`feat/c1` → `feat/c5`)
- **Bảng 5 nhánh / 5 thành viên (rất gọn):**
  - TV1 (`feat/c1-srs-gateway-common`): SRS, `common.yaml`, Gateway, Deploy Cloudflare
  - TV2 (`feat/c2-identity-workspace-contract`): Identity, JWT RS256/JWKS, RBAC, Workspace Saga
  - TV3 (`feat/c3-drafting-catalog-contract`): Drafting v1/v2, Provisions, ETag, Signed Cursor
  - TV4 (`feat/c4-knowledge-graph-contract`): Graph Replica, Relations, Violations `as-of`
  - TV5 (`feat/c5-analysis-asyncapi-bundle`): Audit 16 luật, Impact BFS, AsyncAPI, QA &amp; Newman
- **Kế hoạch Tuần 14:** Tách 4 Worker độc lập nối Cloudflare Service Bindings &amp; Queues consumer thật → Đo tải **Locust** (10/50/200 VUs) chốt SLO → Nối giao diện SvelteKit.

---

### Ghi chú cho Người trình bày (Speaker Notes gợi ý để Slide Agent nhúng vào từng slide)
- Khi tới **Slide 5**, chuyển ngay cửa sổ sang trình duyệt mở `https://soan-luat-soa-backend.nampe.workers.dev/docs` hoặc chạy trực tiếp lệnh `npx newman run tests/postman/SoanLuat-SOA-Week13.postman_collection.json` trên terminal để giảng viên thấy dữ liệu thật chạy trên Cloudflare D1.
