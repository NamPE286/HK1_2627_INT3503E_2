# SRS — Soạn Luật Studio (SOA Edition): Nền tảng Dịch vụ Soạn thảo Luật, Soát Logic Tất định & Phân tích Phạm vi Tác động

**Version:** 3.1 (SOA Redesign — Cloudflare D1)  
**Course:** Kiến trúc hướng dịch vụ — `INT3503E` (`HK1_2627_INT3503E_2`)  
**Base Domain Reuse:** Tái sử dụng lõi nghiệp vụ tất định từ dự án `INT3011E_6` (Soạn Luật Studio)  
**Architecture Style:** Service-Oriented Architecture (API Gateway + 4 Bounded-Context Services + Database-per-Service trên Cloudflare Workers & Cloudflare D1)  
**Tech Stack:** Bun, TypeScript (strict), Elysia, Cloudflare Workers (Wrangler), **Cloudflare D1** (4 isolated SQLite databases), Web Crypto (RS256/PBKDF2), SvelteKit  
**Engineering Rules:** Tuân thủ toàn bộ quy tắc trong [`docs/ai-rules/`](ai-rules/AGENTS.md)  
**Reference Seed Corpus:** Xử phạt vi phạm hành chính giao thông đường bộ Việt Nam (NĐ 100/2019/NĐ-CP, NĐ 123/2021/NĐ-CP, NĐ 168/2024/NĐ-CP, TT 73/2024/TT-BCA, Dự thảo 01/2026/NĐ-CP)

---

## 1. Mục tiêu hệ thống & Định vị môn học

### 1.1. Bối cảnh tái sử dụng

Dự án gốc `INT3011E_6` giải quyết bài toán soạn thảo văn bản quy phạm pháp luật, soát logic luật và phân tích phạm vi tác động trong bối cảnh môn Legal AI, nên được triển khai dạng **modular monolith** trên một Cloudflare Worker duy nhất dùng chung một cơ sở dữ liệu D1 và mang nặng pipeline PDF/LLM, crawler và thí nghiệm ML.

Phiên bản **Soạn Luật Studio (SOA Edition)** tái sử dụng **miền nghiệp vụ và các bộ máy tất định có giá trị cao nhất** của `INT3011E_6`, đồng thời thiết kế lại toàn bộ kiến trúc hệ thống thành **nền tảng hướng dịch vụ (SOA)** chuẩn mực cho môn `INT3503E`:

1. **Tách dịch vụ theo Bounded Context & Database-per-Service:** Phân rã monolith thành `api-gateway` và **4 dịch vụ miền độc lập** (`identity-workspace-service`, `drafting-catalog-service`, `knowledge-graph-service`, `legal-analysis-service`), mỗi dịch vụ sở hữu schema/database riêng, `Dockerfile` riêng, vòng đời triển khai độc lập và không truy vấn chéo database.
2. **Chuẩn hóa thiết kế và quản trị API (API-First & Governance):** Áp dụng triệt để hợp đồng OpenAPI 3.1 (lint tự động bằng Spectral), chuẩn lỗi RFC 9457 (`application/problem+json`), phân trang kép (`cursor` có chữ ký & `offset`), `ETag`/`Cache-Control`, `Idempotency-Key`, phiên bản hóa URI (`/api/v1` vs `/api/v2`), xác thực phi trạng thái JWT (RS256 + JWKS) và phân quyền RBAC.
3. **Giao tiếp đa mô thức & Khả năng chịu lỗi (Sync + Async + Resilience):** Kết hợp giao tiếp đồng bộ REST nội bộ (timeout, retry có backoff, circuit breaker, graceful degradation) với giao tiếp bất đồng bộ hướng sự kiện qua RabbitMQ (Topic Exchange, idempotent consumer, Dead-Letter Queue).
4. **Đo lường chất lượng dịch vụ bằng công cụ chuẩn:** Kiểm thử tự động 4 tầng (`bun test`, Spectral, Postman/Newman, Locust) gắn với các chỉ số **SLO** định lượng.

### 1.2. Câu hỏi định hướng (North-Star Questions)

- **Về nghiệp vụ:** Khi nhà soạn luật tạo hoặc sửa một Điều/Khoản/Điểm trong dự thảo, dự thảo đó có vi phạm 16 quy tắc logic pháp lý tất định hay không, tác động trực tiếp và dây chuyền đa tầng tới những văn bản/điều khoản/chế tài nào, và quy định xử phạt cho một hành vi biến đổi ra sao tại từng mốc thời gian (`as-of`)?
- **Về kiến trúc SOA:** Các năng lực nghiệp vụ trên có thể được phân rã thành những dịch vụ lỏng lẻo (loosely coupled), giao tiếp qua hợp đồng rõ ràng, tiến hóa phiên bản an toàn, chịu lỗi từng phần và đạt SLO dưới tải thực tế như thế nào?

---

## 2. Phạm vi & Ma trận tái sử dụng từ `INT3011E_6`

### 2.1. In scope (Core SOA tinh gọn, 100% tất định)

1. **API Gateway (`api-gateway`):** Điểm vào thống nhất, định tuyến `/api/v1/*` và `/api/v2/*`, xác thực JWT qua JWKS, chuyển tiếp ngữ cảnh người dùng/correlation ID, rate limiting, CORS, tổng hợp tài liệu OpenAPI (`/docs`), chuẩn hóa lỗi RFC 9457 và circuit breaker tới downstream.
2. **Dịch vụ Định danh & Không gian làm việc (`identity-workspace-service`):** Đăng ký/đăng nhập `bcrypt`, cấp/xoay vòng JWT (`access_token` 15 phút, `refresh_token` 7 ngày), expose JWKS công khai (`/.well-known/jwks.json`), phân quyền RBAC (`ADMIN`, `DRAFTER`, `VIEWER`), quản lý đa Workspace cô lập và phát sự kiện `workspace.created` / `workspace.deleted`.
3. **Dịch vụ Soạn thảo & Danh mục Văn bản (`drafting-catalog-service`):** CRUD văn bản quy phạm & dự thảo, quản lý cây cấu trúc **Chương → Mục → Điều → Khoản → Điểm**, lưu lịch sử phiên bản dự thảo (`draft_revisions`), tìm kiếm/lọc/sắp xếp/phân trang kép/sparse fieldsets, khóa lạc quan (`ETag` + `If-Match`) và tiến hóa hợp đồng API **v1 → v2**.
4. **Dịch vụ Đồ thị Tri thức & Lịch sử Xử phạt (`knowledge-graph-service`):** Quản lý `DocumentRelation`, `ProvisionRelation`, `TrafficViolation`, `RuleLineage`, `ViolationRule`, `Sanction` (gồm trạng thái tường minh `point_deduction_applicability`), `SanctionChangeEdge`, truy vấn đồ thị 2 chế độ (`sanction_change` & `document_influence`) và truy vấn hiệu lực theo mốc thời gian (`as-of`).
5. **Dịch vụ Phân tích & Kiểm định Pháp lý (`legal-analysis-service`):** Chạy bộ máy **Soát logic luật tất định** (16 quy tắc, 5 nhóm) và **Phân tích phạm vi tác động** (trực tiếp tầng 1 + lan truyền dây chuyền BFS tầng 2–5 + biến động chế tài + frontier + danh mục đồng bộ hóa); hỗ trợ cả truy vấn đồng bộ theo yêu cầu (có graceful degradation) lẫn tái kiểm định bất đồng bộ qua sự kiện RabbitMQ.
6. **Ứng dụng Web Consumer (`web`):** Giao diện SvelteKit gọn nhẹ tiêu thụ duy nhất `api-gateway` cho các màn hình cốt lõi (`/login`, `/workspaces`, `/drafting`, `/audit`, `/graph`, `/documents`, `/violations`).
7. **Bộ công cụ kiểm định & vận hành SOA:** `docker-compose.yml`, OpenAPI 3.1 + Spectral `.spectral.yml`, Postman/Newman E2E suite, Locust load test + báo cáo SLO, endpoint `/healthz`, `/ready`, `/metrics`.

### 2.2. Out of scope (Chủ động loại bỏ khỏi `INT3011E_6`)

Các thành phần sau của `INT3011E_6` **không** đưa vào phạm vi môn `INT3503E` để giữ hệ thống tinh gọn, 100% tất định, không phụ thuộc API Key bên ngoài khi chấm bài và tập trung tuyệt đối vào chất lượng kiến trúc dịch vụ:

- Luồng nhập PDF bằng LLM (`upload`, `processing`, `llm`, Cloudflare R2 snapshots, queue đọc trang PDF);
- Crawler / Corpus Discovery tự động từ `vbpl.vn`;
- Trợ lý hỏi đáp AI / RAG (`ask`) và Vocabulary MCP Server (`mcp`, `vocabulary`);
- Môi trường LexIDE local-first chạy trên trình duyệt (`ide`, Lean 4 compiler client-side, `showDirectoryPicker`);
- Bộ đánh giá ML, dataset split và ablation baselines (mục 14–15 của SRS cũ) — được thay thế bằng **kiểm thử hợp đồng, kiểm thử tích hợp API và đo tải SLO**.

### 2.3. Ma trận tái sử dụng mã nguồn (`INT3011E_6` → SOA Edition)

| Module trong `INT3011E_6` | Trạng thái | Dịch vụ đích trong SOA Edition | Công việc chuyển đổi chính |
| --- | --- | --- | --- |
| `backend/src/modules/analysis/{logic-audit,logic-audit-crossdoc,impact-scope}.ts` | **Tái sử dụng trực tiếp** | `legal-analysis-service` | Giữ nguyên các pure functions (16 quy tắc + BFS 1–5 tầng); bỏ truy cập trực tiếp D1, thay bằng adapter gọi hợp đồng REST hoặc đọc read-model projection. |
| `backend/src/modules/manual/*`, `documents/*`, `provisions/*` | **Tái sử dụng + Refactor** | `drafting-catalog-service` | Tách thành DB `drafting_db`, bổ sung `draft_revisions`, cursor/offset pagination, `ETag`/`If-Match`, RFC 9457, API v1/v2 và phát event RabbitMQ. |
| `backend/src/modules/graph/*`, `changes/*`, `history/*`, `violations/*`, `identity/*` (chỉ phần deterministic) | **Tái sử dụng + Refactor** | `knowledge-graph-service` | Tách thành DB `graph_db`, bỏ mọi lời gọi LLM extract; chuẩn hóa REST idempotent cho quan hệ (`PUT`/`DELETE`), truy vấn `as-of` và consumer seed/cleanup. |
| `backend/src/modules/auth/*`, `workspaces/*` | **Viết lại theo chuẩn SOA** | `identity-workspace-service` | Thay cookie Better Auth bằng stateless **JWT RS256 + JWKS + Refresh Token + RBAC** khớp Lecture 6; tách logic seed mẫu sang event `workspace.created`. |
| `backend/src/modules/health/*` | **Mở rộng** | Tất cả 5 service | Chuẩn hóa `/healthz` (liveness) và `/ready` (readiness kiểm tra DB/Broker) + `/metrics` khớp Lecture 7. |
| `backend/src/modules/{upload,processing,llm,ask,mcp,vocabulary,ide,dummy}/*` | **Loại bỏ** | — | Không thuộc phạm vi Core SOA tất định. |
| `web/src/routes/{login,workspaces,drafting,audit,graph,documents,violations}` | **Tái sử dụng + Chỉnh API client** | `web` (Consumer) | Chuyển API client sang gọi `api-gateway` với `Authorization: Bearer <token>`, `/api/v1` và `/api/v2`, parse lỗi `application/problem+json`. |
| `web/src/routes/{+page (LexIDE),ask,admin}` | **Loại bỏ** | — | Thay trang chủ `/` bằng Workspace Dashboard / chuyển hướng `/drafting`. |
| `docs/ai-rules/*` | **Giữ nguyên** | `docs/ai-rules/*` | Giữ làm quy chuẩn kỹ thuật bắt buộc cho toàn bộ quá trình hiện thực hóa. |

---

## 3. Actors & Mô hình phân quyền (RBAC + Workspace Scope)

### 3.1. Danh sách Actors

| Actor | Mô tả | Cách xác thực |
| --- | --- | --- |
| **System Admin (`ADMIN`)** | Quản trị toàn hệ thống, quản lý người dùng, xem thống kê/tình trạng vận hành các dịch vụ, tạo/quản lý mọi Workspace và dữ liệu nền chuẩn. | `Bearer <JWT>` với claim `role: "ADMIN"` |
| **Nhà soạn luật (`DRAFTER`)** | Actor nghiệp vụ chính. Tạo và sở hữu các Workspace độc lập; soạn dự thảo, chỉnh sửa cây Điều/Khoản/Điểm, nối quan hệ đồ thị, quản lý quy tắc xử phạt, chạy soát logic & phân tích phạm vi tác động. | `Bearer <JWT>` với claim `role: "DRAFTER"` |
| **Người tra cứu (`VIEWER`)** | Thành viên chỉ đọc trong một Workspace được chia sẻ (hoặc người xem tập văn bản công khai mặc định): tra cứu văn bản, xem đồ thị, xem lịch sử `as-of`, đọc báo cáo soát logic/tác động, không được chỉnh sửa. | `Bearer <JWT>` (`role: "VIEWER"`) hoặc public read-only cho corpus công khai |
| **External API Client** | Công cụ/ứng dụng tích hợp bên ngoài (Postman/Newman, CLI, hệ thống pháp chế khác) gọi trực tiếp REST API theo hợp đồng OpenAPI 3.1. | `Bearer <JWT>` |
| **Internal Service** | Dịch vụ nội bộ gọi dịch vụ khác qua `internal_net` (VD: `legal-analysis-service` lấy snapshot từ `drafting-catalog-service` và `knowledge-graph-service`). | Header nội bộ có chữ ký `X-Service-Token` + chuyển tiếp `X-Correlation-Id`, `X-Workspace-Id` |

### 3.2. Ma trận phân quyền & Mã lỗi chuẩn

| Thao tác | Chưa đăng nhập | `VIEWER` | `DRAFTER` (Owner/Editor của Workspace) | `DRAFTER` (Workspace người khác) | `ADMIN` |
| --- | :---: | :---: | :---: | :---: | :---: |
| Đọc corpus công khai mặc định (`GET /documents`, `/violations`, `/graph`) | `200` | `200` | `200` | `403` | `200` |
| Tạo/Sửa/Xóa Workspace | `401` | `403` | `200`/`201`/`204` | `403` | `200`/`201`/`204` |
| Tạo/Sửa/Xóa Văn bản, Điều/Khoản/Điểm, Cạnh đồ thị, Chế tài | `401` | `403` | `200`/`201`/`204` | `403` | `200`/`201`/`204` |
| Chạy/Xem Soát logic & Phạm vi tác động trong Workspace | `401` | `200` (xem) | `200` | `403` | `200` |
| Quản trị người dùng / Xem thống kê hệ thống (`/api/v1/admin/*`) | `401` | `403` | `403` | `403` | `200` |

Quy tắc phân biệt mã lỗi bảo mật bắt buộc:

- **`401 Unauthorized`**: Thiếu token, token sai chữ ký, hết hạn hoặc sai thông tin đăng nhập.
- **`403 Forbidden`**: Đã xác thực hợp lệ nhưng không đủ `role` hoặc không có quyền trên `workspace_id` được yêu cầu (fail closed).
- **`422 Unprocessable Entity`**: Dùng sai loại token (VD: gửi `access_token` vào endpoint `/api/v1/auth/refresh` thay vì `refresh_token`) hoặc lỗi ngữ nghĩa nghiệp vụ vượt quá validation cú pháp cơ bản.

---

## 4. Định nghĩa miền nghiệp vụ theo Bounded Context

### 4.1. Bounded Context 1 — Identity & Workspace (`identity-workspace-service`)

- **User**: Tài khoản người dùng (`id`, `email` duy nhất, `password_hash` bằng `bcrypt`, `full_name`, `role` thuộc `ADMIN | DRAFTER | VIEWER`, `is_active`).
- **RefreshToken**: Phiên làm mới lưu dưới dạng băm SHA-256 (`token_hash`, `user_id`, `family_id`, `expires_at`, `revoked_at`) để hỗ trợ token rotation và phát hiện tái sử dụng token bị đánh cắp.
- **Workspace**: Không gian dự án lập pháp độc lập (`id`, `owner_user_id`, `name`, `description`, `domain`, `is_public_default`, `created_at`). Mọi dữ liệu nghiệp vụ ở 3 dịch vụ còn lại đều gắn `workspace_id`.
- **WorkspaceMember**: Quyền thành viên trong Workspace (`workspace_id`, `user_id`, `member_role`: `OWNER | EDITOR | VIEWER`).

### 4.2. Bounded Context 2 — Drafting & Legal Catalog (`drafting-catalog-service`)

- **LegalDocument**: Một văn bản quy phạm pháp luật hoặc dự thảo độc lập (`id`, `workspace_id`, `document_number`, `title`, `document_type`: `LAW | DECREE | CIRCULAR | RESOLUTION | DRAFT`, `agency`, `issued_at`, `effective_from`, `effective_to`, `status`: `DRAFT | ACTIVE | AMENDED | REPLACED | REPEALED`, `etag_version`). Một văn bản sửa đổi/thay thế là một `LegalDocument` riêng, không ghi đè thành version của văn bản cũ.
- **Provision**: Đơn vị pháp lý có cấu trúc cây trong một `LegalDocument` với 5 cấp (`CHAPTER` Chương → `SECTION` Mục → `ARTICLE` Điều → `CLAUSE` Khoản → `POINT` Điểm), chứa `parent_id`, `code_label` (VD: `Điều 6`, `Khoản 2`, `Điểm a`), `ordinal_index`, `heading`, `body_text`, `sort_order`.
- **DraftRevision**: Ảnh chụp bất biến (immutable snapshot) của metadata và cây `Provision` tại một mốc lưu trữ có chủ đích (`revision_number`, `commit_message`, `created_by`, `snapshot_json`), phục vụ đối chiếu và kiểm toán thay đổi dự thảo.

### 4.3. Bounded Context 3 — Knowledge Graph & Temporal History (`knowledge-graph-service`)

- **DocumentRelation**: Quan hệ có hướng giữa hai văn bản trong cùng Workspace (`source_document_id → target_document_id`).
  - Nhóm tác động hiệu lực: `AMENDS`, `SUPPLEMENTS`, `AMENDS_OR_SUPPLEMENTS`, `PARTIALLY_REPLACES`, `FULLY_REPLACES`, `PARTIALLY_REPEALS`, `FULLY_REPEALS`, `SUSPENDS`, `RESUMES_EFFECT`, `EXTENDS_EFFECT`, `CORRECTS`.
  - Nhóm phụ thuộc/dẫn chiếu: `GUIDES`, `DETAILS`, `EXPLAINS`, `LEGAL_BASIS`, `REFERENCES`, `CONTINUES_APPLICATION`, `CONSOLIDATES`.
  - Mọi cạnh giữ `scope` (`FULL | PARTIAL | UNKNOWN`), `effective_date`, `evidence_text`, `status` (`ACCEPTED | CANDIDATE | CONFLICT`). Quan hệ ngược (incoming) được suy diễn khi đọc, không lưu bản sao trùng.
- **ProvisionRelation**: Quan hệ có hướng ở cấp Điều/Khoản/Điểm (`AMENDS`, `SUPPLEMENTS`, `REPLACES`, `REPEALS`, `REFERENCES`, `SPLITS_INTO`, `MERGES_INTO`), gắn `evidence_text` và `effective_date`.
- **TrafficViolation**: Danh tính chuẩn (canonical identity) của một hành vi vi phạm (`id`, `workspace_id`, `canonical_name`, `action`, `target`, `location`, `core_conditions`, `aliases[]`). Một hành vi có thể được quy định bởi nhiều `Provision` qua nhiều đời văn bản.
- **RuleLineage**: Chuỗi kế thừa quy tắc theo từng ngữ cảnh/đối tượng phương tiện (VD: hành vi "Vượt đèn đỏ" có 2 lineage song song cho `Ô tô` và `Xe máy`). Không được trộn các ngữ cảnh song song vào một timeline duy nhất.
- **ViolationRule & Sanction**: Liên kết một `RuleLineage` với một `provision_id` cụ thể kèm khoảng hiệu lực `[effective_from, effective_to]` và chế tài có cấu trúc:
  - `fine_min`, `fine_max`, `currency` (mặc định `VND`);
  - `point_deduction_applicability`: `APPLIES | NOT_APPLICABLE | UNKNOWN` (không suy `NOT_APPLICABLE` chỉ từ `points_deducted = null`);
  - `points_deducted` (bắt buộc `1..12` khi `APPLIES`, `null` khi `NOT_APPLICABLE`);
  - `additional_sanctions[]` có kiểu (`LICENSE_SUSPENSION`, `LICENSE_POINT_DEDUCTION`, `VEHICLE_CONFISCATION`, `OTHER`) và `remedial_measures[]`.
- **SanctionChangeEdge & ChangeEvent**: Biểu diễn biến động định lượng giữa quy tắc cũ và mới (tăng nặng/giảm nhẹ/bổ sung/bãi bỏ, % thay đổi mức phạt, thay đổi cơ chế trừ điểm GPLX) phục vụ Chế độ 1 của Lược đồ tác động và dòng thời gian lịch sử hành vi.

### 4.4. Bounded Context 4 — Legal Analysis (`legal-analysis-service`)

- **LogicAuditReport & LogicAuditFinding**: Kết quả kiểm định tất định 100% (không dùng LLM) cho một văn bản trong Workspace, gồm `score` (`0–100`), `status` (`PASS | WARNING | FAIL`), `completeness` (`COMPLETE | PARTIAL`), và danh sách `findings[]` thuộc **16 quy tắc chuẩn / 5 nhóm** tái sử dụng trực tiếp từ `INT3011E_6`:

| Nhóm (`category`) | Mã quy tắc (`code`) | Ý nghĩa kiểm định | Mức độ mặc định |
| --- | --- | --- | --- |
| `STRUCTURE` | `STRUCT_INVALID_HIERARCHY` | Sai thứ bậc cha–con (VD: Điểm đặt trực tiếp dưới Điều) | `ERROR` |
| `STRUCTURE` | `STRUCT_EMPTY_PROVISION` | Điều/Khoản/Điểm có tiêu đề nhưng nội dung rỗng | `WARNING` |
| `STRUCTURE` | `STRUCT_DUPLICATE_NUMBER` | Trùng số hiệu Điều/Khoản/Điểm cùng cấp | `ERROR` |
| `STRUCTURE` | `STRUCT_NUMBERING_GAP` | Nhảy cóc số thứ tự Điều/Khoản/Điểm (`a, b, c, d, đ...`) | `WARNING` |
| `TEMPORAL` | `TEMP_EFFECTIVE_BEFORE_ISSUED` | Ngày hiệu lực sớm hơn ngày ban hành | `ERROR` |
| `TEMPORAL` | `TEMP_SELF_RELATION` | Văn bản tự sửa đổi/thay thế/bãi bỏ chính nó | `ERROR` |
| `TEMPORAL` | `TEMP_AMEND_BEFORE_TARGET_EFFECTIVE` | Hiệu lực văn bản sửa đổi sớm hơn văn bản gốc | `ERROR` |
| `TEMPORAL` | `TEMP_AMEND_REPEALED_TARGET` | Sửa đổi văn bản đã bị thay thế/bãi bỏ toàn bộ | `ERROR` |
| `TEMPORAL` | `TEMP_RELATION_CYCLE` | Chu trình sửa đổi/thay thế mâu thuẫn trên đồ thị văn bản | `ERROR` |
| `REFERENCE` | `REF_BROKEN_INTERNAL_CITATION` | Dẫn chiếu nội văn bản tới Điều/Khoản/Điểm không tồn tại | `ERROR` |
| `REFERENCE` | `REF_UNRESOLVED_EXTERNAL_DOCUMENT` | Dẫn chiếu tới số hiệu văn bản chưa có trong Workspace (frontier) | `WARNING` |
| `REFERENCE` | `REF_UNLINKED_AMENDMENT_CLAUSE` | Có câu lệnh sửa đổi/bãi bỏ trong nội dung nhưng chưa nối cạnh quan hệ | `WARNING` |
| `SANCTION_CONFLICT` | `SANC_INVERTED_FINE_RANGE` | Khung tiền phạt đảo ngược (`fine_min > fine_max`) | `ERROR` |
| `SANCTION_CONFLICT` | `SANC_INVALID_POINT_DEDUCTION` | Mức trừ điểm GPLX ngoài khung luật định (`1–12`) hoặc mâu thuẫn trạng thái | `ERROR` |
| `SANCTION_CONFLICT` | `SANC_IMPLICIT_NORM_CONFLICT` | Xung đột quy phạm ngầm: 2 mức phạt khác nhau cho cùng hành vi còn hiệu lực mà chưa có cạnh sửa/bãi bỏ | `WARNING` |
| `DRAFTING_TECHNIQUE` | `DRAFT_MISSING_EFFECTIVE_DATE` | Dự thảo thiếu ngày dự kiến có hiệu lực thi hành | `INFO` |

- **ImpactScopeReport**: Báo cáo phân tích phạm vi tác động định lượng cho một văn bản/dự thảo với tham số `max_depth` (`1..5`):
  - `directImpacts`: Văn bản chịu tác động trực tiếp tầng 1 (`AMENDS`, `SUPPLEMENTS`, `REPLACES`, `REPEALS`, `SUSPENDS`);
  - `indirectImpacts`: Văn bản chịu tác động dây chuyền tầng `2..max_depth` qua duyệt BFS ngược trên đồ thị phụ thuộc (`GUIDES`, `DETAILS`, `EXPLAINS`, `LEGAL_BASIS`, `REFERENCES`, `AMENDS`), kèm đường lan truyền `impactPath[]`;
  - `affectedProvisions`, `sanctionShifts`, `affectedSubjects`;
  - `unresolvedFrontier`: Danh sách số hiệu văn bản được dẫn chiếu nhưng vắng mặt trong Workspace;
  - `synchronizationChecklist`: Danh mục khuyến nghị sửa đổi đồng bộ gắn mức ưu tiên (`HIGH | MEDIUM | LOW`).

---

## 5. Kiến trúc Hướng dịch vụ (SOA System Architecture)

### 5.1. Sơ đồ tổng thể hệ thống

```mermaid
flowchart LR
    Web["SvelteKit Web App (:5173)"] -->|"HTTPS / REST + Bearer JWT"| GW["API Gateway - Elysia (:8080) - AuthN, RateLimit, OpenAPI, CB"]
    Client["External Clients (Postman / Newman / Locust)"] -->|"REST /api/v1 & /api/v2"| GW

    GW -->|"Sync REST"| ID["identity-workspace-service (:8081)"]
    GW -->|"Sync REST"| DR["drafting-catalog-service (:8082)"]
    GW -->|"Sync REST"| GR["knowledge-graph-service (:8083)"]
    GW -->|"Sync REST"| AN["legal-analysis-service (:8084)"]

    AN -->|"Internal REST (Snapshot)"| DR
    AN -->|"Internal REST (Graph & Rules)"| GR

    ID --> IDDB[("Cloudflare D1: IDENTITY_DB")]
    DR --> DRDB[("Cloudflare D1: DRAFTING_DB")]
    GR --> GRDB[("Cloudflare D1: GRAPH_DB")]
    AN --> ANDB[("Cloudflare D1: ANALYSIS_DB")]

    ID -.->|"Publish workspace.*"| MQ["Event Bus / Cloudflare Queues (legal.events + DLQ)"]
    DR -.->|"Publish document.* / provision.*"| MQ
    GR -.->|"Publish graph.* / sanction.*"| MQ
    MQ -.->|"Consume seed / cleanup"| DR
    MQ -.->|"Consume seed / cleanup"| GR
    MQ -.->|"Consume auto re-audit"| AN
    AN -.->|"Publish audit.completed"| MQ
```

### 5.2. Service Catalog & Trách nhiệm sở hữu

| Dịch vụ | Port nội bộ | Database riêng | Phạm vi sở hữu (Bounded Context) | Giao tiếp đồng bộ (Sync) | Giao tiếp bất đồng bộ (Async) |
| --- | :---: | --- | --- | --- | --- |
| `api-gateway` | `8080` | Không (in-memory/Redis rate limit & JWKS cache) | Edge routing (`/api/v1`, `/api/v2`), verify JWT qua JWKS, `X-Correlation-Id`, rate limiting, CORS, RFC 9457 normalization, Circuit Breaker, Swagger UI tổng hợp. | Proxy REST tới 4 service; pull `/.well-known/jwks.json` từ `identity-workspace-service`. | Không |
| `identity-workspace-service` | `8081` | `identity_db` | User Auth (`bcrypt`, JWT RS256, Refresh Token rotation), JWKS, RBAC, Workspace CRUD & Membership authorization. | Phục vụ `/api/v1/auth/*`, `/api/v1/workspaces/*`, `/api/v1/admin/*`, `/internal/v1/workspaces/:id/access`. | **Publish:** `workspace.created`, `workspace.deleted`. |
| `drafting-catalog-service` | `8082` | `drafting_db` | CRUD `LegalDocument`, cây `Provision`, `DraftRevision`, tìm kiếm/lọc/phân trang kép, `ETag`, versioning v1 & v2. | Phục vụ `/api/v1/documents/*`, `/api/v2/documents/*`, `/internal/v1/workspaces/:id/documents-snapshot`. | **Publish:** `document.created`, `document.updated`, `document.deleted`, `provision.mutated`.<br/>**Consume:** `workspace.created` (seed 5 văn bản mẫu), `workspace.deleted` (dọn dữ liệu). |
| `knowledge-graph-service` | `8083` | `graph_db` | `DocumentRelation`, `ProvisionRelation`, `TrafficViolation`, `RuleLineage`, `ViolationRule`, `Sanction`, `SanctionChangeEdge`, truy vấn đồ thị 2 chế độ và truy vấn `as-of`. | Phục vụ `/api/v1/graph`, `/api/v1/document-relations/*`, `/api/v1/provision-relations/*`, `/api/v1/violations/*`, `/internal/v1/workspaces/:id/graph-snapshot`. | **Publish:** `graph.relation_changed`, `sanction.changed`.<br/>**Consume:** `workspace.created` (seed cạnh & khung phạt mẫu), `workspace.deleted`, `document.deleted`. |
| `legal-analysis-service` | `8084` | `analysis_db` | Bộ máy Soát logic 16 quy tắc, Bộ máy Phân tích phạm vi tác động (1-hop + BFS 2–5 tầng), lưu `audit_runs`, `impact_reports`, cache tổng quan Workspace. | Phục vụ `/api/v1/documents/:id/audit`, `/api/v2/documents/:id/audit`, `/api/v1/documents/:id/impact`, `/api/v1/workspaces/:id/audit-summary`; gọi internal REST tới `drafting` & `graph`. | **Publish:** `audit.completed`, `audit.critical_finding_detected`.<br/>**Consume:** `document.updated`, `provision.mutated`, `graph.relation_changed`, `sanction.changed`, `workspace.deleted`. |

### 5.3. Luồng giao tiếp liên dịch vụ

#### Luồng A — Đồng bộ: Chạy Soát logic luật kèm xác thực JWKS và Graceful Degradation

```mermaid
sequenceDiagram
    actor User as Nhà soạn luật
    participant GW as api-gateway
    participant ID as identity-workspace-service
    participant AN as legal-analysis-service
    participant DR as drafting-catalog-service
    participant GR as knowledge-graph-service

    User->>GW: GET /api/v1/documents/{docId}/audit (Bearer JWT, X-Workspace-Id)
    GW->>GW: Verify JWT via cached JWKS + Rate limit + Gen X-Correlation-Id
    GW->>ID: GET /internal/v1/workspaces/{wsId}/access?userId=...
    ID-->>GW: 200 { allowed: true, memberRole: "DRAFTER" }
    GW->>AN: Forward GET /api/v1/documents/{docId}/audit (User/Role/Workspace/Correlation headers)

    par Fetch bounded snapshots (timeout 2000ms)
        AN->>DR: GET /internal/v1/workspaces/{wsId}/documents-snapshot
        DR-->>AN: 200 { documents[], provisions[] }
    and
        AN->>GR: GET /internal/v1/workspaces/{wsId}/graph-snapshot
        alt Graph service healthy
            GR-->>AN: 200 { docRelations[], provRelations[], rules[], sanctions[] }
            AN->>AN: Run all 16 rules (completeness: COMPLETE)
        else Graph service timeout / Circuit OPEN
            AN->>AN: Run intra-document STRUCTURE & DRAFTING rules (completeness: PARTIAL)
        end
    end

    AN->>AN: Persist audit_run to analysis_db
    AN-->>GW: 200 LogicAuditReport (ETag, X-Correlation-Id)
    GW-->>User: 200 JSON response
```

#### Luồng B — Bất đồng bộ: Tạo Workspace có dữ liệu mẫu & Tự động cập nhật tổng quan kiểm định

```mermaid
sequenceDiagram
    actor User as Nhà soạn luật
    participant GW as api-gateway
    participant ID as identity-workspace-service
    participant MQ as RabbitMQ (legal.events)
    participant DR as drafting-catalog-service
    participant GR as knowledge-graph-service
    participant AN as legal-analysis-service

    User->>GW: POST /api/v1/workspaces { name, seed_sample: true }
    GW->>ID: Forward POST (Idempotency-Key)
    ID->>ID: Insert workspace into identity_db
    ID-)MQ: Publish workspace.created { event_id, workspace_id, seed_sample: true }
    ID-->>GW: 201 Created + Location: /api/v1/workspaces/{wsId}
    GW-->>User: 201 Created

    MQ-)DR: Deliver workspace.created (queue: drafting.workspace.events)
    DR->>DR: Check processed_events(event_id) -> Seed 5 mẫu văn bản & provisions
    DR-)MQ: Publish document.created (batch ready)

    MQ-)GR: Deliver workspace.created (queue: graph.workspace.events)
    GR->>GR: Check processed_events(event_id) -> Seed relations, violations, rules, sanctions
    GR-)MQ: Publish graph.relation_changed

    MQ-)AN: Deliver graph.relation_changed (queue: analysis.reeval.events)
    AN->>AN: Recompute workspace audit summary cache & persist
    AN-)MQ: Publish audit.completed
```

#### Chuẩn phong bì sự kiện (Event Envelope)

Mọi thông điệp xuất lên RabbitMQ Exchange `legal.events` (loại `topic`, `durable: true`) phải tuân theo schema JSON thống nhất:

```json
{
    "event_id": "0195f1c0-8b2a-7c1d-9a4e-123456789abc",
    "event_type": "provision.mutated",
    "schema_version": "1.0",
    "occurred_at": "2026-12-01T10:15:00.000Z",
    "producer": "drafting-catalog-service",
    "correlation_id": "req_0195f1c08b2a",
    "workspace_id": "ws_0195f1a2...",
    "payload": {
        "document_id": "doc_0195f1b0...",
        "provision_id": "prov_0195f1b8...",
        "operation": "UPDATED"
    }
}
```

Quy tắc bắt buộc với consumer:

1. **Idempotent Consumer:** Mỗi service có bảng `processed_events(event_id PRIMARY KEY, processed_at)` để bỏ qua thông điệp trùng lặp (at-least-once delivery).
2. **Dead-Letter Queue (DLQ):** Nếu xử lý thất bại sau tối đa 3 lần retry (backoff `1s → 5s → 15s`), RabbitMQ tự động định tuyến message sang `<queue>.dlq` để giám sát và replay, không làm nghẽn hàng đợi chính.

### 5.4. Chiến lược Database-per-Service trên Cloudflare D1

- Hệ thống sử dụng **Cloudflare D1** với **4 cơ sở dữ liệu D1 độc lập** khai báo trong `wrangler.jsonc` (`IDENTITY_DB`, `DRAFTING_DB`, `GRAPH_DB`, `ANALYSIS_DB`), mỗi cơ sở dữ liệu có thư mục migration SQL riêng (`migrations/identity`, `migrations/drafting`, `migrations/graph`, `migrations/analysis`).
- **Cấm tuyệt đối Foreign Key và SQL JOIN xuyên service.** Mỗi service module chỉ được cấp binding D1 thuộc phạm vi sở hữu của mình; tham chiếu liên dịch vụ chỉ lưu dưới dạng định danh bất biến UUID (`workspace_id`, `document_id`, `provision_id`).
- Dữ liệu seed mẫu khi `seed_sample: true` dùng bộ **ID tất định theo `(workspace_id, template_key)`** để `drafting-catalog` và `knowledge-graph` có thể khởi tạo dữ liệu mẫu khớp chính xác 100% mà không phụ thuộc truy vấn chéo database.

### 5.5. Resilience & Fault Tolerance Patterns

| Cơ chế | Cấu hình tiêu chuẩn | Mục đích |
| --- | --- | --- |
| **Timeout Budget** | Gateway → Service: `5000 ms`; Service → Internal Service: `2000 ms`; DB query: `1500 ms`. | Ngăn chặn hiệu ứng treo dây chuyền (cascading hang). |
| **Bounded Retry + Jitter** | Tối đa 2 lần thử lại (`100 ms`, `300 ms` + random jitter `0–50 ms`) **chỉ cho** request idempotent (`GET`, `PUT`, `DELETE`) khi gặp lỗi mạng hoặc HTTP `502`/`503`/`504`. | Phục hồi lỗi mạng thoáng qua mà không gây bão retry. |
| **Circuit Breaker** | Trạng thái `CLOSED → OPEN` khi 5 lỗi liên tiếp (hoặc tỷ lệ lỗi > 50% trong 10 request); giữ `OPEN` trong `15s` rồi chuyển `HALF-OPEN` cho phép 2 probe request. | Ngắt nhanh khi downstream sập, trả `503` nhanh hoặc kích hoạt fallback. |
| **Graceful Degradation** | Khi `knowledge-graph-service` bị `OPEN`/timeout trong lúc soát logic, `legal-analysis-service` vẫn trả kết quả soát nội văn bản (nhóm `STRUCTURE`, `DRAFTING_TECHNIQUE`, nội bộ `REFERENCE`) kèm `completeness: "PARTIAL"` và cảnh báo tường minh. | Chứng minh rõ lợi ích chống lỗi cục bộ của SOA khi bảo vệ đồ án. |
| **Idempotency-Key** | Các thao tác tạo tài nguyên (`POST /workspaces`, `POST /documents`, `POST /documents/:id/audits`) hỗ trợ header `Idempotency-Key` (lưu cache `24h` theo `(user_id, route, key)`). Gửi lại cùng key trả đúng response ban đầu; gửi cùng key nhưng khác body trả `409 Conflict`. | Bảo đảm an toàn khi client/network retry các lệnh ghi. |

### 5.6. Triển khai Container & Cấu trúc Repository

Mỗi dịch vụ đóng gói bằng **multi-stage `Dockerfile`** trên ảnh `oven/bun:1-alpine`, chạy dưới non-root user, được điều phối bởi `docker-compose.yml` với 2 mạng tách biệt:

- `edge_net`: Chứa `web` (`:5173`) và `api-gateway` (`:8080`).
- `internal_net` (`internal: true`): Chứa `api-gateway`, 4 microservices (`:8081`–`:8084`), `postgres`, và `rabbitmq` (`:5672`, management UI `:15672` map ra local khi dev). Không service nội bộ nào mở cổng trực tiếp ra ngoài trừ khi bật override debug.

Cấu trúc mã nguồn đề xuất cho phần đồ án trong repository:

```text
.
├── AGENTS.md
├── docs/
│   ├── ai-rules/                  # Giữ nguyên bộ quy tắc kỹ thuật từ INT3011E_6
│   ├── srs.md                     # Tài liệu SRS này
│   └── openapi/                   # Hợp đồng OpenAPI 3.1 + .spectral.yml
├── gateway/                       # api-gateway (:8080) + Dockerfile
├── services/
│   ├── identity-workspace/        # (:8081) + Drizzle schema + Dockerfile
│   ├── drafting-catalog/          # (:8082) + Drizzle schema + Dockerfile
│   ├── knowledge-graph/           # (:8083) + Drizzle schema + Dockerfile
│   └── legal-analysis/            # (:8084) + Pure audit/impact engines + Dockerfile
├── packages/
│   └── shared-contracts/          # Kiểu RFC 9457, Event Envelope, Cursor signer, Correlation helper
├── web/                           # SvelteKit Consumer App (:5173)
├── tests/
│   ├── postman/                   # Newman E2E collections & environments
│   └── load/                      # Locust load test scripts & SLO reports
└── docker-compose.yml
```

---

## 6. Chuẩn Hợp đồng API & Quản trị SOA

### 6.1. Contract-First OpenAPI 3.1 & Spectral Linting

- Mỗi dịch vụ khai báo tệp OpenAPI 3.1 riêng (`openapi.yaml`), `api-gateway` tổng hợp thành tài liệu thống nhất tại `GET /openapi.yaml` và giao diện tương tác `GET /docs`.
- Toàn bộ đặc tả phải vượt qua bộ quy tắc **Spectral** (`.spectral.yml`, kế thừa `spectral:oas`) không có lỗi mức `error`:
  - `operation-operationId: error` (mọi operation có `operationId` duy nhất theo chuẩn `<service>.<action>`);
  - `response-204-no-content: error` (mọi phản hồi `204` không được khai báo `content`);
  - `response-200-has-fields: error` (mọi phản hồi `200` JSON phải mô tả ít nhất 1 thuộc tính rõ kiểu);
  - `error-responses-problem-json: error` (mọi phản hồi `400/401/403/404/409/422/429/500/503` phải dùng media type `application/problem+json` tham chiếu schema `ProblemDetails`);
  - `paths-versioned-prefix: error` (mọi đường dẫn công khai trừ `/healthz`, `/ready`, `/metrics`, `/docs`, `/.well-known/*` đều phải bắt đầu bằng `/api/v1/` hoặc `/api/v2/`).

### 6.2. Chuẩn lỗi thống nhất RFC 9457 (`application/problem+json`)

Mọi phản hồi lỗi (`4xx` và `5xx`) từ Gateway hoặc bất kỳ dịch vụ nào đều **bắt buộc** trả header `Content-Type: application/problem+json` (bất kể header `Accept` của client) với cấu trúc thống nhất:

```json
{
    "type": "https://api.soanluat.local/problems/validation-error",
    "title": "Validation Failed",
    "status": 400,
    "detail": "effective_from must be in YYYY-MM-DD format.",
    "instance": "/api/v1/documents",
    "correlation_id": "req_0195f1c08b2a",
    "errors": [
        {
            "field": "effective_from",
            "message": "Expected ISO date YYYY-MM-DD"
        }
    ]
}
```

- HTTP status code luôn trùng khớp tuyệt đối với trường `status` trong body.
- Lỗi chưa được xử lý (`500 Internal Server Error`) chỉ trả thông điệp trung tính (`"An unexpected internal error occurred."`), ghi stack trace kèm `correlation_id` vào structured server log, **tuyệt đối không lộ** SQL, stack trace hoặc thông tin cấu hình nội bộ.

### 6.3. Quy ước REST, Caching & Khóa lạc quan

- **URI hướng tài nguyên:** Danh từ số nhiều viết thường bằng dấu gạch ngang (`documents`, `provisions`, `document-relations`, `violations`, `rule-lineages`); tránh động từ trong URI (ngoại lệ duy nhất cho hành động xác thực `/auth/login`, `/auth/refresh`, `/auth/logout` và RPC khởi chạy phiên phân tích dạng tài nguyên `POST /documents/{id}/audits`).
- **Ngữ nghĩa HTTP:**
  - `POST` tạo mới → `201 Created` kèm header `Location: /api/v1/<resource>/{id}` và body tài nguyên;
  - `PUT` gán quan hệ hoặc thay thế toàn bộ → `200 OK` hoặc `201 Created`, có tính **idempotent**;
  - `PATCH` cập nhật một phần → `200 OK`;
  - `DELETE` xóa tài nguyên → `204 No Content` với **body rỗng**, ID đã xóa **không bao giờ tái sử dụng** (UUIDv7).
- **Caching & Optimistic Concurrency:**
  - Các endpoint đọc tài nguyên (`GET /documents/{id}`, `GET /graph`, `GET /documents/{id}/audit`) trả `ETag` mạnh và `Cache-Control` phù hợp; hỗ trợ `If-None-Match` → `304 Not Modified`.
  - Cập nhật tài liệu/điều khoản (`PATCH /documents/{id}`, `PATCH /provisions/{id}`) hỗ trợ `If-Match: "<etag>"`; nếu phiên bản đã bị người khác sửa trước đó, trả **`412 Precondition Failed`** (`application/problem+json`) tránh mất dữ liệu do ghi đè đồng thời.

### 6.4. Phân trang kép, Lọc, Sắp xếp & Sparse Fieldsets

Áp dụng nhất quán trên tất cả endpoint trả danh sách (`GET /api/v1/workspaces`, `/documents`, `/provisions`, `/violations`, `/document-relations`):

- **Phân trang kép (`strategy=cursor|offset`, mặc định `cursor`):**
  - `limit`: số nguyên `1..100` (mặc định `20`; ngoài khoảng trả `400`).
  - `strategy=cursor`: trả `next_cursor` là chuỗi opaque được ký **HMAC-SHA256** ràng buộc `(last_id, sort, filter_context)` (tránh cursor drift khi đổi filter/sort — khớp Lecture 3 `b3`). Cursor giả mạo hoặc lệch context trả `400`.
  - `strategy=offset`: nhận `offset >= 0` (hoặc `page`, `size`), trả thêm `total_items`, `total_pages`, cùng liên kết điều hướng `links: { self, next, prev }`.
- **Sắp xếp đa trường:** `sort=-effective_from,document_number` (dấu `-` là giảm dần; luôn tự động gắn tie-breaker `id` để kết quả tất định; tên trường ngoài whitelist trả `400`).
- **Lọc theo thuộc tính:** VD `document_type=DECREE&status=ACTIVE&agency=...&q=...`.
- **Sparse Fieldsets:** `fields=id,document_number,title,status` để giảm payload mạng; tên trường không tồn tại trả `400`.

### 6.5. Phiên bản hóa API & Tiến hóa hợp đồng (`/api/v1` vs `/api/v2`)

Hệ thống sử dụng **URI Path Versioning** (khớp Lecture 9) và minh họa trực tiếp một **breaking change có kiểm soát** giữa `v1` và `v2` dùng chung cơ sở dữ liệu nghiệp vụ:

| Khía cạnh | `/api/v1/documents/{documentId}` (v1 — Deprecated dần) | `/api/v2/documents/{documentId}` (v2 — Current) |
| --- | --- | --- |
| Cấu trúc ngày hiệu lực | Phẳng: `issued_at`, `effective_from`, `effective_to`, `status` ở top-level. | Nhóm đối tượng có ngữ nghĩa: `lifecycle: { issued_at, effective_from, effective_to, status, is_effective_now }`. |
| Cấu trúc điều khoản | Mảng phẳng `provisions[]` (client tự dựng cây theo `parent_id`). | Cây lồng nhau `provision_tree[]` kèm `stats: { total_articles, total_clauses, total_points }`. |
| Siêu dữ liệu tiến hóa | Trả thêm HTTP header `Deprecation: true`, `Sunset: Wed, 31 Dec 2027 23:59:59 GMT`, `Link: </api/v2/documents/{id}>; rel="successor-version"`. | Không có header deprecation; là hợp đồng chuẩn cho client mới. |

Tương tự, `GET /api/v2/documents/{documentId}/audit` nhóm `findings` theo `by_category` kèm `summary_metrics` và `completeness` chuẩn hóa, trong khi `v1` giữ danh sách `findings[]` phẳng để đảm bảo tương thích ngược.

### 6.6. Xác thực Stateless JWT (RS256 + JWKS) & Rate Limiting

- **Cặp khóa bất đối xứng RS256:** `identity-workspace-service` giữ private key để ký JWT (`iss`, `sub`, `email`, `role`, `type: "access"`, `jti`, `iat`, `exp`) và công khai public key tại `GET /.well-known/jwks.json` (kèm `kid` để xoay vòng khóa).
- **Xác thực tại Gateway:** `api-gateway` cache JWKS và tự kiểm tra chữ ký + hạn dùng của `access_token` (TTL `15 phút`) mà không cần truy vấn DB người dùng trên mỗi request.
- **Refresh Token:** TTL `7 ngày`, lưu hash SHA-256 trong `identity_db`. Khi gọi `POST /api/v1/auth/refresh`, hệ thống thu hồi token cũ và cấp cặp `access_token` + `refresh_token` mới (rotation). Gửi `access_token` vào `/refresh` trả `422`.
- **Rate Limiting tại Gateway:** Sliding-window theo IP (cho endpoint công khai/login: `20 req/phút`) và theo `user_id` (cho API xác thực: `120 req/phút`). Trả header `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`; khi vượt ngưỡng trả `429 Too Many Requests` (`application/problem+json`) kèm `Retry-After`.

---

## 7. Functional Requirements

### Nhóm 1 — API Gateway

#### FR-01 — Unified Edge Routing, AuthN, Rate Limiting & Aggregation
`api-gateway` phải:
1. Định tuyến chính xác toàn bộ request `/api/v1/*` và `/api/v2/*` tới đúng dịch vụ đích và gắn/chuyển tiếp `X-Correlation-Id`;
2. Kiểm tra `Authorization: Bearer <JWT>` bằng JWKS đã cache cho mọi route bảo vệ, kiểm tra quyền truy cập Workspace qua `identity-workspace-service` (có cache ngắn hạn 30s vô hiệu hóa theo event) và chèn header nội bộ đã ký `X-User-Id`, `X-User-Role`, `X-Workspace-Id`;
3. Áp dụng rate limiting theo IP/User và trả `429` theo RFC 9457 khi vượt hạn mức;
4. Bao bọc mọi lỗi downstream (`502/503/504`, timeout, circuit open) sang định dạng `application/problem+json` thống nhất;
5. Cung cấp đặc tả tổng hợp tại `GET /openapi.yaml` và Swagger UI tại `GET /docs`.

### Nhóm 2 — Identity & Workspace Service

#### FR-02 — Stateless JWT Authentication & JWKS
`identity-workspace-service` phải:
1. Cho phép đăng ký tài khoản mới (`POST /api/v1/auth/register`) với mật khẩu tối thiểu 8 ký tự, băm bằng `bcrypt` (cost >= 10), mặc định `role = DRAFTER`; email trùng trả `409 Conflict`;
2. Cho phép đăng nhập (`POST /api/v1/auth/login`) trả `access_token` (15 phút), `refresh_token` (7 ngày), `token_type: "Bearer"`, `expires_in: 900`; sai thông tin trả `401`;
3. Hỗ trợ `POST /api/v1/auth/refresh` xoay vòng refresh token (dùng access token trả `422`, dùng token đã thu hồi trả `401` và thu hồi toàn bộ token family);
4. Hỗ trợ `POST /api/v1/auth/logout` thu hồi refresh token (`204`) và `GET /api/v1/auth/me` trả hồ sơ người dùng hiện tại;
5. Cung cấp public key tại `GET /.well-known/jwks.json`.

#### FR-03 — RBAC, Multi-Workspace Isolation & Async Seeding
`identity-workspace-service` phải:
1. Cung cấp CRUD Workspace (`GET/POST /api/v1/workspaces`, `GET/PATCH/DELETE /api/v1/workspaces/{workspaceId}`), hỗ trợ quản lý thành viên (`POST/DELETE /api/v1/workspaces/{workspaceId}/members`);
2. Kiểm soát chặt quyền sở hữu/thành viên phía server: mọi truy cập trái phép sang Workspace khác trả `403 Forbidden`;
3. Phát sự kiện `workspace.created` (gồm cờ `seed_sample`) khi tạo Workspace mới và `workspace.deleted` khi xóa Workspace;
4. Cung cấp endpoint quản trị `GET /api/v1/admin/stats` chỉ cho phép role `ADMIN` (`403` với `DRAFTER`/`VIEWER`);
5. Cung cấp endpoint nội bộ `GET /internal/v1/workspaces/{workspaceId}/access` cho `api-gateway`.

### Nhóm 3 — Drafting & Catalog Service

#### FR-04 — Legal Document Lifecycle CRUD & API Evolution (v1/v2)
`drafting-catalog-service` phải:
1. Hỗ trợ tạo mới văn bản/dự thảo (`POST /api/v1/documents`) trả `201 Created` + `Location` + `ETag`, hỗ trợ `Idempotency-Key`;
2. Hỗ trợ cập nhật metadata/ngày hiệu lực (`PATCH /api/v1/documents/{documentId}`) với kiểm tra `If-Match` (`412` nếu ETag cũ) và xóa văn bản (`DELETE` → `204`);
3. Phục vụ đồng thời `GET /api/v1/documents/{documentId}` (schema phẳng + header `Deprecation`/`Sunset`) và `GET /api/v2/documents/{documentId}` (schema `lifecycle` + `provision_tree`);
4. Phát sự kiện `document.created`, `document.updated`, `document.deleted` lên RabbitMQ.

#### FR-05 — Structured Provision Tree Authoring
`drafting-catalog-service` phải:
1. Hỗ trợ CRUD cây cấu trúc 5 cấp `CHAPTER → SECTION → ARTICLE → CLAUSE → POINT` dưới `/api/v1/documents/{documentId}/provisions`;
2. Kiểm tra tính hợp lệ cơ bản của `parent_id` thuộc cùng `document_id`, trả `400`/`404` khi tham chiếu sai;
3. Hỗ trợ tạo và đọc ảnh chụp phiên bản dự thảo (`POST/GET /api/v1/documents/{documentId}/revisions`);
4. Phát sự kiện `provision.mutated` sau mỗi thay đổi thành công và tự động tăng `etag_version` của văn bản cha.

#### FR-06 — Document Search, Filtering, Dual Pagination & Sample Seeding Consumer
`drafting-catalog-service` phải:
1. Hỗ trợ truy vấn `GET /api/v1/documents` theo chuẩn mục 6.4 (`q`, `document_type`, `status`, `agency`, `sort`, `fields`, `strategy=cursor|offset`, `limit`, `cursor`/`offset`);
2. Tiêu thụ sự kiện `workspace.created` (idempotent theo `event_id`): khi `seed_sample = true`, tự động nạp 5 văn bản pháp lý giao thông mẫu (NĐ 100/2019, NĐ 123/2021, NĐ 168/2024, TT 73/2024, Dự thảo 01/2026) cùng cây Điều/Khoản/Điểm mẫu;
3. Tiêu thụ `workspace.deleted` để xóa sạch văn bản và điều khoản thuộc Workspace bị xóa;
4. Cung cấp `GET /internal/v1/workspaces/{workspaceId}/documents-snapshot` cho `legal-analysis-service`.

### Nhóm 4 — Knowledge Graph & Violation History Service

#### FR-07 — Document & Provision Relations (Idempotent Authoring)
`knowledge-graph-service` phải:
1. Hỗ trợ tạo/cập nhật idempotent (`PUT`) và xóa (`DELETE` → `204`) quan hệ cấp văn bản (`document-relations`) và cấp điều khoản (`provision-relations`) kèm `relation_type`, `scope`, `effective_date`, `evidence_text`;
2. Hỗ trợ liệt kê quan hệ outgoing và suy diễn incoming của một văn bản (`GET /api/v1/documents/{documentId}/relations`) và một điều khoản (`GET /api/v1/provisions/{provisionId}/relations`);
3. Tách biệt trạng thái `ACCEPTED`, `CANDIDATE`, `CONFLICT` trong phản hồi; không trộn candidate vào đồ thị đã xác nhận;
4. Phát sự kiện `graph.relation_changed` khi có thay đổi cạnh.

#### FR-08 — Dual-Mode Legal Graph Query
`knowledge-graph-service` phải:
1. Cung cấp `GET /api/v1/graph?mode=sanction_change|document_influence|all` trả về tập `nodes[]` và `edges[]` theo 2 chế độ:
   - **Chế độ 1 (`sanction_change`):** Biến động mức xử phạt hành vi qua các văn bản (`SanctionChangeEdge`);
   - **Chế độ 2 (`document_influence`):** Quan hệ ảnh hưởng giữa văn bản và điều khoản (`DocumentRelation` + `ProvisionRelation`);
2. Hỗ trợ CRUD `SanctionChangeEdge` (`/api/v1/sanction-edges`) và trả `ETag` để tối ưu cache phía client.

#### FR-09 — Traffic Violations, RuleLineages & Structured Sanctions
`knowledge-graph-service` phải:
1. Hỗ trợ CRUD và tìm kiếm hành vi vi phạm (`GET/POST /api/v1/violations`, `GET/PATCH/DELETE /api/v1/violations/{violationId}`) với phân trang kép, lọc và `fields`;
2. Hỗ trợ quản lý `RuleLineage` và `ViolationRule` gắn với `Sanction` có cấu trúc, bắt buộc kiểm tra ràng buộc nhất quán dữ liệu ngay tại biên API:
   - `point_deduction_applicability = APPLIES` yêu cầu `points_deducted` là số nguyên dương (hoặc lưu rõ để Audit Service bắt lỗi nếu vượt `12` trong kịch bản dự thảo kiểm thử);
   - `point_deduction_applicability = NOT_APPLICABLE` yêu cầu `points_deducted = null` và không có `SanctionEffect` loại `LICENSE_POINT_DEDUCTION`;
   - `effective_from <= effective_to` khi `effective_to` khác `null`.
3. Phát sự kiện `sanction.changed` khi quy tắc hoặc chế tài thay đổi.

#### FR-10 — Deterministic Temporal `as-of` Query & Semantic Change History
`knowledge-graph-service` phải:
1. Hỗ trợ truy vấn quy tắc có hiệu lực tại mốc thời gian bất kỳ: `GET /api/v1/violations/{violationId}/rules?as_of=YYYY-MM-DD` (mặc định là ngày hiện tại; định dạng ngày sai trả `400`);
2. Trả kết quả tách theo từng `RuleLineage` (không gộp ô tô và xe máy vào một dòng quy tắc), thể hiện rõ trạng thái hiệu lực (`ACTIVE | SUPERSEDED | REPEALED | NOT_YET_EFFECTIVE`) và trạng thái trừ điểm (`APPLIES | NOT_APPLICABLE | UNKNOWN`);
3. Cung cấp dòng thời gian lịch sử và biến động ngữ nghĩa (`GET /api/v1/violations/{violationId}/history`) chỉ rõ nguồn văn bản, điều khoản, quan hệ thay đổi, chênh lệch khung phạt và thay đổi cơ chế trừ điểm GPLX;
4. Tiêu thụ `workspace.created` (seed quan hệ & hành vi mẫu), `document.deleted` và `workspace.deleted` (dọn cạnh/quy tắc mồ côi) và cung cấp `GET /internal/v1/workspaces/{workspaceId}/graph-snapshot`.

### Nhóm 5 — Legal Analysis Service

#### FR-11 — Deterministic Legal Logic Audit (16 Rules / 5 Categories)
`legal-analysis-service` phải:
1. Chạy toàn bộ **16 quy tắc tất định thuộc 5 nhóm** (`STRUCTURE`, `TEMPORAL`, `REFERENCE`, `SANCTION_CONFLICT`, `DRAFTING_TECHNIQUE` tại mục 4.4) cho văn bản được chỉ định thông qua `GET /api/v1/documents/{documentId}/audit` và `GET /api/v2/documents/{documentId}/audit`;
2. Trả về `score` (`0–100`), `status` (`PASS | WARNING | FAIL`), `completeness` (`COMPLETE | PARTIAL`) và danh sách `findings[]` gồm `code`, `category`, `severity`, `provision_id`, `related_document_id`, `evidence`, `suggestion`;
3. Hỗ trợ khởi chạy và lưu lịch sử phiên kiểm định (`POST /api/v1/documents/{documentId}/audits` có `Idempotency-Key`, `GET /api/v1/documents/{documentId}/audits` phân trang);
4. Đảm bảo kết quả **100% tất định và tái lập**: cùng snapshot đầu vào luôn sinh đúng cùng danh sách `findings[]` và `score`.

#### FR-12 — Direct & Cascading Impact Scope Analysis (1–5 Hops)
`legal-analysis-service` phải:
1. Cung cấp `GET /api/v1/documents/{documentId}/impact?max_depth=1..5` (mặc định `3`; ngoài khoảng `1..5` trả `400`);
2. Xác định chính xác:
   - `direct_impacts` (tầng 1): văn bản bị trực tiếp sửa đổi/bổ sung/thay thế/bãi bỏ/đình chỉ;
   - `indirect_impacts` (tầng `2..max_depth`): văn bản phụ thuộc ngược qua BFS (`GUIDES`, `DETAILS`, `EXPLAINS`, `LEGAL_BASIS`, `REFERENCES`, `AMENDS`) kèm `impact_path[]` và lý do lan truyền;
   - `affected_provisions`, `sanction_shifts` (% biến động), `affected_subjects`;
   - `unresolved_frontier` (văn bản được trích dẫn chưa có trong Workspace);
   - `synchronization_checklist` ưu tiên `HIGH | MEDIUM | LOW`.

#### FR-13 — Workspace Audit Summary & Event-Driven Automatic Re-Audit
`legal-analysis-service` phải:
1. Cung cấp `GET /api/v1/workspaces/{workspaceId}/audit-summary` trả tổng quan toàn Workspace (tổng văn bản, số lỗi/cảnh báo, điểm nhất quán trung bình, danh sách văn bản rủi ro cao);
2. Tiêu thụ các sự kiện `document.updated`, `provision.mutated`, `graph.relation_changed`, `sanction.changed` từ RabbitMQ để tự động tính lại và cập nhật cache tổng quan Workspace bất đồng bộ, đồng thời phát sự kiện `audit.completed` (và `audit.critical_finding_detected` nếu phát hiện lỗi `ERROR` mới).

#### FR-14 — Graceful Degradation under Downstream Failure
Khi `knowledge-graph-service` không khả dụng (timeout 2s hoặc Circuit Breaker mở):
1. `GET /api/v1/documents/{documentId}/audit` vẫn hoàn thành phần kiểm định nội văn bản từ `drafting-catalog-service`, trả `200 OK` với `completeness: "PARTIAL"`, `degraded_dependencies: ["knowledge-graph-service"]` và cảnh báo rõ những quy tắc liên văn bản chưa chạy được;
2. `GET /api/v1/documents/{documentId}/impact` trả `503 Service Unavailable` (`application/problem+json`) kèm `Retry-After` vì phân tích lan truyền phụ thuộc trực tiếp vào đồ thị; không bao giờ trả dữ liệu rỗng giả tạo làm người dùng hiểu nhầm là "không có tác động".

### Nhóm 6 — Observability & Web Consumer

#### FR-15 — Health, Readiness, Metrics & Distributed Correlation
Mọi dịch vụ (Gateway + 4 backend service) phải:
1. Expose `GET /healthz` (liveness — trả `200 { "status": "ok", "service": "...", "version": "..." }`);
2. Expose `GET /ready` (readiness — kiểm tra kết nối thật tới PostgreSQL / RabbitMQ / JWKS; trả `200` khi sẵn sàng hoặc `503` khi mất phụ thuộc);
3. Expose `GET /metrics` (đếm tổng request theo route/status, histogram độ trễ, trạng thái Circuit Breaker);
4. Ghi log dạng JSON có cấu trúc gồm `timestamp`, `level`, `service`, `correlation_id`, `method`, `path`, `status`, `duration_ms` (tuyệt đối không log mật khẩu, token hay `Authorization` header).

#### FR-16 — SvelteKit Consumer Web App
`web` tái sử dụng giao diện SvelteKit từ `INT3011E_6` cho 7 route cốt lõi (`/login`, `/workspaces`, `/drafting`, `/audit`, `/graph`, `/documents`, `/violations`), chỉ giao tiếp với `api-gateway`, tự động làm mới JWT khi access token hết hạn và hiển thị thông báo lỗi đọc từ `application/problem+json`.

---

## 8. API Catalog chi tiết

Mọi endpoint công khai đi qua `api-gateway` (`http://localhost:8080`). Các endpoint gắn `[WS]` yêu cầu header `X-Workspace-Id` (nếu bỏ qua sẽ dùng Workspace công khai mặc định đối với các thao tác đọc được phép).

### 8.1. Auth, Admin & Workspaces (`identity-workspace-service`)

| Method | Path | Auth / Role | Mô tả & Status Codes |
| --- | --- | --- | --- |
| `GET` | `/.well-known/jwks.json` | Public | Public JWKS verify JWT RS256 (`200`) |
| `POST` | `/api/v1/auth/register` | Public | Đăng ký tài khoản (`201` + `Location`, `400`, `409`) |
| `POST` | `/api/v1/auth/login` | Public | Đăng nhập, cấp Access + Refresh JWT (`200`, `401`) |
| `POST` | `/api/v1/auth/refresh` | Refresh JWT | Xoay vòng token (`200`, `401`, `422`) |
| `POST` | `/api/v1/auth/logout` | Refresh JWT | Thu hồi phiên (`204`, `401`) |
| `GET` | `/api/v1/auth/me` | Bearer JWT | Thông tin tài khoản hiện tại (`200`, `401`) |
| `GET` | `/api/v1/workspaces` | Bearer JWT | Danh sách Workspace của user (`200`, phân trang kép) |
| `POST` | `/api/v1/workspaces` | `DRAFTER`/`ADMIN` | Tạo Workspace mới (`seed_sample`, `Idempotency-Key`; `201` + `Location`) |
| `GET` | `/api/v1/workspaces/{workspaceId}` | Member | Chi tiết Workspace (`200`, `403`, `404`) |
| `PATCH` | `/api/v1/workspaces/{workspaceId}` | Owner/`ADMIN` | Cập nhật thông tin Workspace (`200`, `403`, `404`) |
| `DELETE` | `/api/v1/workspaces/{workspaceId}` | Owner/`ADMIN` | Xóa Workspace & phát `workspace.deleted` (`204`, `403`, `404`) |
| `PUT` | `/api/v1/workspaces/{workspaceId}/members/{userId}` | Owner/`ADMIN` | Gán/cập nhật quyền thành viên idempotent (`200`/`201`) |
| `DELETE` | `/api/v1/workspaces/{workspaceId}/members/{userId}` | Owner/`ADMIN` | Gỡ thành viên (`204`) |
| `GET` | `/api/v1/admin/stats` | `ADMIN` only | Thống kê người dùng & Workspace toàn hệ thống (`200`, `403`) |

### 8.2. Documents, Provisions & Revisions (`drafting-catalog-service`) `[WS]`

| Method | Path | Auth / Role | Mô tả & Status Codes |
| --- | --- | --- | --- |
| `GET` | `/api/v1/documents` | Public/Member | Tìm kiếm, lọc, `sort`, `fields`, phân trang `cursor`/`offset` (`200`) |
| `POST` | `/api/v1/documents` | `DRAFTER`/`ADMIN` | Tạo văn bản/dự thảo (`Idempotency-Key`; `201` + `Location` + `ETag`) |
| `GET` | `/api/v1/documents/{documentId}` | Public/Member | Chi tiết văn bản v1 (phẳng + `Deprecation`/`Sunset` + `ETag`; `200`, `304`, `404`) |
| `GET` | `/api/v2/documents/{documentId}` | Public/Member | Chi tiết văn bản v2 (`lifecycle` + `provision_tree` + `stats` + `ETag`; `200`, `304`, `404`) |
| `PATCH` | `/api/v1/documents/{documentId}` | `DRAFTER`/`ADMIN` | Cập nhật văn bản, hỗ trợ `If-Match` (`200`, `404`, `412`) |
| `DELETE` | `/api/v1/documents/{documentId}` | `DRAFTER`/`ADMIN` | Xóa văn bản (`204`, `404`) |
| `GET` | `/api/v1/documents/{documentId}/provisions` | Public/Member | Danh sách Điều/Khoản/Điểm (lọc theo `level`, `parent_id`, phân trang; `200`) |
| `POST` | `/api/v1/documents/{documentId}/provisions` | `DRAFTER`/`ADMIN` | Thêm Chương/Mục/Điều/Khoản/Điểm (`201` + `Location`) |
| `PATCH` | `/api/v1/documents/{documentId}/provisions/{provisionId}` | `DRAFTER`/`ADMIN` | Sửa nội dung/vị trí điều khoản (`If-Match`; `200`, `412`) |
| `DELETE` | `/api/v1/documents/{documentId}/provisions/{provisionId}` | `DRAFTER`/`ADMIN` | Xóa điều khoản và nhánh con (`204`) |
| `GET` | `/api/v1/documents/{documentId}/revisions` | Member | Lịch sử các bản chụp dự thảo (`200`) |
| `POST` | `/api/v1/documents/{documentId}/revisions` | `DRAFTER`/`ADMIN` | Tạo bản chụp bất biến mới (`201` + `Location`) |

### 8.3. Knowledge Graph, Violations & Temporal `as-of` (`knowledge-graph-service`) `[WS]`

| Method | Path | Auth / Role | Mô tả & Status Codes |
| --- | --- | --- | --- |
| `GET` | `/api/v1/graph` | Public/Member | Lược đồ 2 chế độ (`?mode=sanction_change\|document_influence\|all`; `200` + `ETag`) |
| `GET` | `/api/v1/documents/{documentId}/relations` | Public/Member | Quan hệ outgoing/incoming của văn bản (`accepted` tách `candidates`; `200`) |
| `PUT` | `/api/v1/document-relations/{relationId}` | `DRAFTER`/`ADMIN` | Tạo/cập nhật cạnh quan hệ văn bản idempotent (`200`/`201`) |
| `DELETE` | `/api/v1/document-relations/{relationId}` | `DRAFTER`/`ADMIN` | Xóa cạnh quan hệ văn bản (`204`) |
| `GET` | `/api/v1/provisions/{provisionId}/relations` | Public/Member | Quan hệ ở cấp Điều/Khoản/Điểm (`200`) |
| `PUT` | `/api/v1/provision-relations/{relationId}` | `DRAFTER`/`ADMIN` | Tạo/cập nhật cạnh quan hệ điều khoản idempotent (`200`/`201`) |
| `DELETE` | `/api/v1/provision-relations/{relationId}` | `DRAFTER`/`ADMIN` | Xóa cạnh quan hệ điều khoản (`204`) |
| `PUT` | `/api/v1/sanction-edges/{edgeId}` | `DRAFTER`/`ADMIN` | Tạo/cập nhật cạnh biến động chế tài (`200`/`201`) |
| `DELETE` | `/api/v1/sanction-edges/{edgeId}` | `DRAFTER`/`ADMIN` | Xóa cạnh biến động chế tài (`204`) |
| `GET` | `/api/v1/violations` | Public/Member | Tìm kiếm hành vi vi phạm (`q`, `sort`, `fields`, phân trang kép; `200`) |
| `POST` | `/api/v1/violations` | `DRAFTER`/`ADMIN` | Tạo hành vi vi phạm mới (`201` + `Location`) |
| `GET` | `/api/v1/violations/{violationId}` | Public/Member | Chi tiết hành vi & các `RuleLineage` (`200`, `404`) |
| `GET` | `/api/v1/violations/{violationId}/rules` | Public/Member | Truy vấn quy tắc hiệu lực tại mốc `?as_of=YYYY-MM-DD` (`200`, `400`, `404`) |
| `POST` | `/api/v1/violations/{violationId}/rules` | `DRAFTER`/`ADMIN` | Thêm `ViolationRule` + `Sanction` vào lineage (`201`, `422`) |
| `GET` | `/api/v1/violations/{violationId}/history` | Public/Member | Lịch sử chuyển đổi quy tắc & semantic diff theo lineage (`200`, `404`) |

### 8.4. Legal Logic Audit & Impact Scope (`legal-analysis-service`) `[WS]`

| Method | Path | Auth / Role | Mô tả & Status Codes |
| --- | --- | --- | --- |
| `GET` | `/api/v1/documents/{documentId}/audit` | Public/Member | Chạy soát logic 16 quy tắc v1 (danh sách `findings[]` phẳng; `200` + `ETag`, `404`) |
| `GET` | `/api/v2/documents/{documentId}/audit` | Public/Member | Soát logic v2 (nhóm theo `by_category`, `summary_metrics`, `completeness`; `200`) |
| `POST` | `/api/v1/documents/{documentId}/audits` | `DRAFTER`/`ADMIN` | Chạy và lưu phiên kiểm định có đối chiếu (`Idempotency-Key`; `201` + `Location`) |
| `GET` | `/api/v1/documents/{documentId}/audits` | Member | Lịch sử các lần kiểm định của văn bản (phân trang; `200`) |
| `GET` | `/api/v1/documents/{documentId}/impact` | Public/Member | Phân tích phạm vi tác động (`?max_depth=1..5`; `200`, `400`, `404`, `503`) |
| `GET` | `/api/v1/workspaces/{workspaceId}/audit-summary` | Member | Tổng quan điểm nhất quán & rủi ro toàn Workspace (`200`, `403`) |

### 8.5. Internal Service-to-Service Endpoints (chỉ trên `internal_net`)

- `GET http://identity-workspace:8081/internal/v1/workspaces/{workspaceId}/access?userId={userId}`
- `GET http://drafting-catalog:8082/internal/v1/workspaces/{workspaceId}/documents-snapshot`
- `GET http://knowledge-graph:8083/internal/v1/workspaces/{workspaceId}/graph-snapshot`
- Mọi service: `GET /healthz`, `GET /ready`, `GET /metrics`.

---

## 9. Data Model theo từng Service Database

```mermaid
erDiagram
    %% identity_db
    USERS ||--o{ REFRESH_TOKENS : owns
    USERS ||--o{ WORKSPACES : owns
    WORKSPACES ||--o{ WORKSPACE_MEMBERS : has
    USERS ||--o{ WORKSPACE_MEMBERS : joins

    %% drafting_db (isolated DB, links via workspace_id UUID)
    LEGAL_DOCUMENTS ||--o{ PROVISIONS : contains
    PROVISIONS ||--o{ PROVISIONS : parent_of
    LEGAL_DOCUMENTS ||--o{ DRAFT_REVISIONS : snapshots

    %% graph_db (isolated DB, links via workspace_id/document_id/provision_id UUID)
    TRAFFIC_VIOLATIONS ||--o{ RULE_LINEAGES : separates
    RULE_LINEAGES ||--o{ VIOLATION_RULES : tracks
    VIOLATION_RULES ||--|| SANCTIONS : applies
    SANCTIONS ||--o{ SANCTION_EFFECTS : includes
    RULE_LINEAGES ||--o{ CHANGE_EVENTS : records

    %% analysis_db (isolated DB)
    AUDIT_RUNS ||--o{ AUDIT_FINDINGS : produces
```

### Tóm tắt bảng & ràng buộc cốt lõi theo từng DB

1. **`identity_db` (`identity-workspace-service`):**
   - `users(id, email UNIQUE, password_hash, full_name, role, is_active, created_at, updated_at)`
   - `refresh_tokens(id, user_id FK, token_hash UNIQUE, family_id, expires_at, revoked_at, created_at)`
   - `workspaces(id, owner_user_id FK, name, description, domain, is_public_default, created_at, updated_at)`
   - `workspace_members(workspace_id FK, user_id FK, member_role, PRIMARY KEY(workspace_id, user_id))`
   - `idempotency_keys(key_hash PRIMARY KEY, user_id, route, request_hash, response_status, response_body, expires_at)`
2. **`drafting_db` (`drafting-catalog-service`):**
   - `legal_documents(id, workspace_id, document_number, title, document_type, agency, issued_at, effective_from, effective_to, status, etag_version, created_at, updated_at)` — index `(workspace_id, document_number)`, `(workspace_id, status, effective_from DESC)`.
   - `provisions(id, workspace_id, document_id FK, parent_id FK, level, code_label, ordinal_index, heading, body_text, sort_order, created_at, updated_at)` — index `(document_id, sort_order)`.
   - `draft_revisions(id, workspace_id, document_id FK, revision_number, commit_message, created_by, snapshot_json, created_at)`.
   - `processed_events(event_id PRIMARY KEY, processed_at)` và `idempotency_keys(...)`.
3. **`graph_db` (`knowledge-graph-service`):**
   - `document_relations(id, workspace_id, source_document_id, target_document_id, relation_type, scope, effective_date, evidence_text, status, created_at)`
   - `provision_relations(id, workspace_id, source_provision_id, target_provision_id, relation_type, effective_date, evidence_text, status, created_at)`
   - `sanction_change_edges(id, workspace_id, source_document_id, target_document_id, violation_id, direction, delta_percent, summary, created_at)`
   - `traffic_violations(id, workspace_id, canonical_name, action, target, location, core_conditions, aliases_json, created_at)`
   - `rule_lineages(id, workspace_id, violation_id FK, subject_context, vehicle_type, created_at)`
   - `violation_rules(id, workspace_id, lineage_id FK, document_id, provision_id, effective_from, effective_to, status)` — ràng buộc `CHECK (effective_to IS NULL OR effective_from <= effective_to)`.
   - `sanctions(id, violation_rule_id FK UNIQUE, fine_min, fine_max, currency, point_deduction_applicability, points_deducted, remedial_measures_json)` — ràng buộc nhất quán `NOT_APPLICABLE => points_deducted IS NULL`.
   - `sanction_effects(id, sanction_id FK, effect_type, duration_min_months, duration_max_months, details)`
   - `change_events(id, workspace_id, lineage_id FK, from_rule_id, to_rule_id, change_type, semantic_diff_json, effective_date)`
   - `processed_events(event_id PRIMARY KEY, processed_at)`.
4. **`analysis_db` (`legal-analysis-service`):**
   - `audit_runs(id, workspace_id, document_id, score, status, completeness, degraded_deps_json, triggered_by, created_at)`
   - `audit_findings(id, audit_run_id FK, code, category, severity, provision_id, related_document_id, related_provision_id, evidence, suggestion)`
   - `workspace_audit_cache(workspace_id PRIMARY KEY, total_documents, error_count, warning_count, avg_score, summary_json, etag, updated_at)`
   - `processed_events(event_id PRIMARY KEY, processed_at)` và `idempotency_keys(...)`.

---

## 10. Non-functional Requirements & SLOs

### NFR-01 — Performance & Service Level Objectives (SLOs)
Đo trên môi trường Docker Compose (tất cả dịch vụ chạy cục bộ với dữ liệu mẫu 50 văn bản / 1.000 điều khoản) bằng **Locust**:

| Nhóm Endpoint | Tải chuẩn (Normal Load) | Mục tiêu độ trễ (p95) | Tỷ lệ lỗi tối đa |
| --- | --- | :---: | :---: |
| Đọc/Tìm kiếm (`GET /api/v1/documents`, `/violations`, `/graph`) | 50 VUs trong 5 phút | **< 200 ms** | **< 1%** |
| Kiểm định & Tác động (`GET /audit`, `/impact`, `/rules?as_of=`) | 50 VUs trong 5 phút | **< 300 ms** | **< 1%** |
| Tải đột biến (Spike Test) | 200 VUs trong 30 giây | **< 600 ms** (không tính `429`) | **0% lỗi `5xx` unhandled** |

### NFR-02 — Security & Multi-Workspace Isolation
Tuân thủ [`docs/ai-rules/safety.md`](ai-rules/safety.md):
- Validate mọi input bằng schema chặt tại ranh giới từng service; không dùng `any`;
- Mật khẩu lưu bằng `bcrypt`, JWT ký RS256, refresh token lưu dạng hash và xoay vòng;
- Mọi thao tác đọc/ghi trên tài nguyên có `workspace_id` bắt buộc xác thực quyền phía server; không lộ bí mật/token trong log, test hay error body.

### NFR-03 — Reliability, Resilience & Idempotency
- Không có điểm lỗi đơn về mặt nghiệp vụ kiểm định nội văn bản (graceful degradation khi `knowledge-graph-service` lỗi);
- Các lệnh `PUT`, `DELETE`, `POST` có `Idempotency-Key` và mọi RabbitMQ consumer đảm bảo idempotent;
- Mọi lời gọi liên dịch vụ có timeout tường minh và circuit breaker.

### NFR-04 — Data & Eventual Consistency
- Bảo toàn toàn bộ bất biến dữ liệu miền (mục 9);
- Sự kiện bất đồng bộ (`workspace.created` seed mẫu, auto re-audit) hội tụ trong **< 3 giây** ở tải bình thường; lỗi kéo dài được chuyển vào DLQ và ghi log cảnh báo.

### NFR-05 — Traceability, Explainability & Determinism
- 100% `LogicAuditFinding`, `ImpactScopeReport`, và kết quả `as-of` phải truy vết được tới `document_id`, `provision_id`, `evidence` và `effective_date` cụ thể;
- Kết quả kiểm định và phân tích tác động **tất định 100%**, tái lập chính xác qua mọi lần chạy.

### NFR-06 — Observability
- Toàn bộ 5 service xuất structured JSON log mang chung `X-Correlation-Id` cho phép truy vết trọn vẹn một request xuyên từ Gateway → Services → RabbitMQ consumer;
- Health/Readiness probes (`/healthz`, `/ready`) được khai báo làm Docker `HEALTHCHECK` trong `docker-compose.yml`.

### NFR-07 — Contract & Code Maintainability
- Tuân thủ nghiêm [`docs/ai-rules/principles.md`](ai-rules/principles.md) và [`docs/ai-rules/code-style.md`](ai-rules/code-style.md) (TypeScript strict, 4 spaces, không lạm dụng abstraction dư thừa, file tách gọn theo trách nhiệm);
- Mọi thay đổi API phải cập nhật tệp OpenAPI 3.1 trước khi implement và vượt qua `spectral lint`.

---

## 11. Chiến lược Kiểm thử & Chất lượng API (4 Tầng)

Tuân thủ [`docs/ai-rules/testing.md`](ai-rules/testing.md) (Red → Green → Refactor) và quy trình Lecture 8:

1. **Tầng 1 — Unit & Pure Domain Tests (`bun test`):**
   - Kiểm thử toàn bộ 16 quy tắc soát logic (happy path + edge cases), thuật toán BFS tác động 1–5 tầng (gồm chống vòng lặp vô hạn), bộ giải hiệu lực `as-of` theo `RuleLineage`, bộ ký/xác minh HMAC cursor và bộ validate RFC 9457.
2. **Tầng 2 — API Contract Governance (`Spectral`):**
   - Chạy `spectral lint docs/openapi/gateway.yaml services/*/openapi.yaml --fail-severity=error` trong CI; chặn merge nếu vi phạm bất kỳ luật OpenAPI nào.
3. **Tầng 3 — Automated E2E & Integration Lifecycle (`Postman / Newman`):**
   - Collection chuỗi end-to-end chạy qua `api-gateway`:
     1. Register → Login → Verify `/me` → Test `401` thiếu token → Test `403` `DRAFTER` gọi `/admin/stats` → Test `422` gửi access token vào `/refresh` → Refresh token thành công;
     2. Create Workspace (`seed_sample: true`) → Xác nhận event bất đồng bộ đã seed đủ 5 văn bản và đồ thị;
     3. CRUD Document + Provisions → Test `ETag` / `If-None-Match` (`304`) và `If-Match` (`412`) → Test `Idempotency-Key` (`201` trùng khớp / `409` khác payload);
     4. Test phân trang `cursor` + `offset`, `sort`, `fields` và trường hợp cursor sai ngữ cảnh (`400` `application/problem+json`);
     5. Test so sánh hợp đồng `GET /api/v1/documents/{id}` (kèm header `Deprecation`/`Sunset`) vs `GET /api/v2/documents/{id}`;
     6. Test nghiệp vụ cốt lõi: tiêm lỗi khung phạt ngược & dẫn chiếu treo → chạy `audit` (nhận `FAIL`) → sửa điều khoản → chạy lại `audit` (nhận `PASS`) → chạy `impact?max_depth=3` xác nhận lan truyền tới `TT 73/2024/TT-BCA` → chạy `violations/{id}/rules?as_of=2022-06-01` vs hiện tại;
     7. Test chịu lỗi: dừng container `knowledge-graph-service` → gọi `GET /api/v1/documents/{id}/audit` xác nhận `200` + `completeness: "PARTIAL"`, gọi `/impact` xác nhận `503` `application/problem+json`.
4. **Tầng 4 — Load & Stress Testing (`Locust`):**
   - 3 kịch bản chuẩn lưu báo cáo trong `tests/load/reports/`:
     - **Baseline (CI Smoke):** 10 VUs, ramp 2 VU/s, 30s;
     - **Normal (SLO Verification):** 50 VUs, ramp 5 VU/s, 5 phút;
     - **Spike (Resilience & Rate Limit):** 200 VUs, ramp 50 VU/s, 30s.

---

## 12. Acceptance Criteria

Hệ thống đạt chuẩn nghiệm thu môn `INT3503E` khi thỏa mãn toàn bộ các tiêu chí sau:

1. **AC-01:** Toàn bộ stack (Gateway + 4 microservices + PostgreSQL + RabbitMQ + Web) khởi chạy hoàn chỉnh bằng một lệnh `docker compose up --build`; mọi container đạt trạng thái `healthy` qua `/healthz` và `/ready`.
2. **AC-02:** 4 dịch vụ sử dụng 4 database tách biệt; kiểm tra quyền DB xác nhận không tồn tại truy vấn hay Foreign Key xuyên dịch vụ.
3. **AC-03:** Toàn bộ đặc tả OpenAPI 3.1 vượt qua `spectral lint` với **0 error** và hiển thị đầy đủ tại `GET /docs`.
4. **AC-04:** Mọi lỗi `4xx`/`5xx` (kể cả route không tồn tại `404`, sai method `405`, lỗi validation `400`, lỗi hệ thống `500`) đều trả `Content-Type: application/problem+json` đủ 5 trường RFC 9457 + `correlation_id` và không lộ stack trace.
5. **AC-05:** Luồng Auth JWT RS256 + JWKS + Refresh Token rotation + RBAC hoạt động chính xác (`401` chưa xác thực, `403` sai role hoặc sai Workspace, `422` dùng sai loại token).
6. **AC-06:** Tạo Workspace với `seed_sample: true` trả `201` + `Location`, phát sự kiện `workspace.created` qua RabbitMQ để `drafting-catalog-service` và `knowledge-graph-service` tự động nạp đồng bộ 5 văn bản mẫu, đồ thị quan hệ và quy tắc xử phạt trong vòng 3 giây.
7. **AC-07:** Gửi lặp cùng `event_id` trên RabbitMQ không tạo dữ liệu trùng lặp (idempotent consumer); thông điệp lỗi sau 3 lần retry được đẩy vào DLQ.
8. **AC-08:** Các endpoint tạo tài nguyên hỗ trợ `Idempotency-Key`; cập nhật văn bản/điều khoản hỗ trợ `ETag`/`If-Match` (`412` khi xung đột); đọc tài nguyên hỗ trợ `If-None-Match` (`304`).
9. **AC-09:** Các endpoint danh sách hỗ trợ đầy đủ `strategy=cursor|offset`, signed cursor ràng buộc filter+sort, `sort`, `fields` và bộ lọc thuộc tính.
10. **AC-10:** Cả `/api/v1/documents/{id}` (kèm `Deprecation` & `Sunset`) và `/api/v2/documents/{id}` (kèm `lifecycle` & `provision_tree`) hoạt động song song trên cùng dữ liệu mà không phá vỡ client cũ.
11. **AC-11:** Bộ máy soát logic phát hiện chính xác đầy đủ **16 quy tắc tất định thuộc 5 nhóm**; cùng đầu vào luôn trả kết quả nhất quán.
12. **AC-12:** Bộ máy phân tích phạm vi tác động tính chính xác tầng 1 (trực tiếp), tầng 2–5 (dây chuyền BFS, VD: `Dự thảo 01/2026 → NĐ 168/2024 → TT 73/2024`), `sanction_shifts`, `unresolved_frontier` và `synchronization_checklist`.
13. **AC-13:** Lược đồ 2 chế độ (`sanction_change` & `document_influence`) và truy vấn lịch sử `as-of` tách đúng theo `RuleLineage`, giữ rõ `point_deduction_applicability` (`APPLIES / NOT_APPLICABLE / UNKNOWN`).
14. **AC-14:** Khi dừng `knowledge-graph-service`, Circuit Breaker kích hoạt; `/audit` vẫn trả `200` với `completeness: "PARTIAL"` (graceful degradation) và `/impact` trả `503` chuẩn RFC 9457.
15. **AC-15:** Rate limiting tại `api-gateway` chặn request vượt ngưỡng bằng `429 Too Many Requests` + `Retry-After`.
16. **AC-16:** `X-Correlation-Id` xuất hiện xuyên suốt log JSON của Gateway, các dịch vụ đồng bộ và các event consumer bất đồng bộ.
17. **AC-17:** 100% unit tests (`bun test`) và toàn bộ collection E2E Newman vượt qua với 0 failed assertion.
18. **AC-18:** Báo cáo tải Locust đạt SLO mục tiêu ở mức 50 VUs (`p95 < 200 ms` cho read, `p95 < 300 ms` cho audit/impact, error rate `< 1%`) và 0 lỗi `5xx` unhandled ở kịch bản Spike 200 VUs.

---

## 13. Kịch bản Demo Bảo vệ Đồ án

### Phần 1 — Hạ tầng SOA, Contract & Bảo mật (3 phút)
1. Chạy `docker compose ps` chứng minh 5 dịch vụ + PostgreSQL (4 DB) + RabbitMQ + Web đều `healthy`; gọi nhanh `/healthz` và `/ready`.
2. Mở Swagger UI tại `http://localhost:8080/docs` và chạy `spectral lint` chứng minh **0 lỗi hợp đồng**.
3. Minh họa Auth & RBAC: đăng nhập `DRAFTER`, gọi `/api/v1/admin/stats` nhận `403 application/problem+json`, gọi `/api/v1/auth/refresh` bằng access token nhận `422`, xoay vòng bằng refresh token thành công.

### Phần 2 — Luồng nghiệp vụ & Event-Driven Choreography (4 phút)
4. Tạo Workspace mới (`seed_sample: true`) kèm `Idempotency-Key` → mở RabbitMQ UI cho thấy sự kiện `workspace.created` được phân phối sang `drafting-catalog-service` và `knowledge-graph-service`, rồi kích hoạt `legal-analysis-service` cập nhật cache tổng quan.
5. Trên giao diện `/drafting`: thêm một Khoản mới vào **Dự thảo 01/2026/NĐ-CP** cố ý đặt khung phạt đảo ngược và dẫn chiếu tới `Điều 99` không tồn tại → chuyển tab **Soát logic** thấy ngay lỗi `SANC_INVERTED_FINE_RANGE`, `REF_BROKEN_INTERNAL_CITATION` → sửa lại và thấy điểm nhất quán tăng lên `100/100` (`PASS`).
6. Mở tab **Phạm vi tác động** (`max_depth=3`) → thấy rõ tầng 1 (`168/2024/NĐ-CP`), tầng 2 dây chuyền (`73/2024/TT-BCA`), biến động khung phạt và danh mục khuyến nghị đồng bộ hóa.
7. Mở `/violations` → truy vấn hành vi "Vượt đèn đỏ" tại mốc `as_of=2022-06-01` (NĐ 123/2021, `NOT_APPLICABLE` trừ điểm) so với hiện tại (NĐ 168/2024, `APPLIES` trừ điểm GPLX), tách riêng lineage Ô tô và Xe máy.

### Phần 3 — Tiến hóa API, Chịu lỗi & Đo tải SLO (3 phút)
8. Gọi song song `GET /api/v1/documents/{id}` (chỉ ra header `Deprecation` & `Sunset`, cấu trúc phẳng) và `GET /api/v2/documents/{id}` (cấu trúc `lifecycle` + `provision_tree`).
9. Gọi `GET /api/v1/documents?strategy=cursor&limit=2&sort=-effective_from&fields=id,document_number,title` và thử sửa filter khi dùng lại cursor cũ → trả `400 application/problem+json`.
10. Chạy `docker compose stop knowledge-graph-service` → gọi lại `/audit` chứng minh **Graceful Degradation** (`200`, `completeness: "PARTIAL"`) và gọi `/impact` chứng minh **Circuit Breaker** (`503` chuẩn RFC 9457) → bật lại service và cho thấy log truy vết theo cùng `X-Correlation-Id`.
11. Trình chiếu kết quả chạy **Newman** (100% pass) và bảng báo cáo **Locust** (Baseline / Normal 50 VUs / Spike 200 VUs đạt SLO).

---

## 14. Đối chiếu Chuẩn đầu ra Môn học `INT3503E` (`HK1_2627_INT3503E_2`)

| Buổi học / Chủ đề trong `kthdv` | Nội dung lý thuyết cốt lõi | Ánh xạ trực tiếp trong SRS này |
| --- | --- | --- |
| **Lecture 1** | REST CRUD cơ bản, HTTP status (`200/201/204/400/404`), `Location`, ID không tái sử dụng, unit test. | Mục 6.3, 8.1–8.4 (UUIDv7, `201+Location`, `204` empty body), Tầng 1 test (`bun test`). |
| **Lecture 2** | Nguyên lý REST, `PUT`/`PATCH`, lọc/tìm kiếm, phân trang + links, `Cache-Control`/`ETag`. | Mục 6.3 & 6.4 (`ETag`, `If-None-Match` → `304`, `If-Match` → `412`, `Cache-Control`, navigation links). |
| **Lecture 3** | Thiết kế URI tài nguyên & sub-resource (`b1`), **RFC 9457 Problem Details** (`b2`), **Signed Cursor Pagination + Sort + Sparse Fieldsets** (`b3`). | Mục 6.2 (`application/problem+json`), Mục 6.4 (HMAC signed cursor, `sort`, `fields`), Mục 8.3 (`PUT`/`DELETE` quan hệ idempotent). |
| **Lecture 4** | Đặc tả **OpenAPI 3.x** (Contract-First), Swagger UI. | Mục 6.1 (`openapi.yaml` từng service + tổng hợp tại Gateway `/docs`). |
| **Lecture 5** | Data Modeling & Resource Design (ERD → REST resources, JSON Schema, dual pagination `offset`/`cursor`, Postman). | Mục 4, Mục 6.4 (dual pagination), Mục 9 (ERD tách 4 DB). |
| **Lecture 6** | **Authentication & Authorization**: `bcrypt`, stateless **JWT** (Access 15m + Refresh 7d), **RBAC** (`401`/`403`/`422`). | Mục 3.2, Mục 6.6, FR-02 & FR-03 (nâng cấp thêm **RS256 + JWKS** chuẩn SOA phân tán). |
| **Lecture 7** | Backend Service Architecture, `/healthz` & `/ready` probes, **Docker** containerization. | Mục 5.6, FR-15 (multi-stage Bun `Dockerfile` từng service + `docker-compose.yml` + healthchecks). |
| **Lecture 8** | API Testing & Governance: Unit/Schema tests, **Spectral** OpenAPI linting, **Newman** E2E collections, **Locust** load testing & **SLO**. | Mục 6.1, Mục 10 (NFR-01 SLOs), Mục 11 (4 tầng kiểm thử + 3 kịch bản Locust). |
| **Lecture 9** | **API Versioning & Evolution** (URI Path Versioning `/api/v1` vs `/api/v2`, breaking changes). | Mục 6.5, FR-04 & FR-11 (v1 vs v2 trên `Documents` và `Audit`, kèm header `Deprecation` & `Sunset`). |
| **SOA Nâng cao** | Service Decomposition, API Gateway, Event-Driven Messaging (RabbitMQ + DLQ + Idempotent Consumer), Resilience (Timeout/Retry/Circuit Breaker/Graceful Degradation), Distributed Tracing (`X-Correlation-Id`). | Mục 5.1–5.5, FR-01, FR-13, FR-14, FR-15. |
