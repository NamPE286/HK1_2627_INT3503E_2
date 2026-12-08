# Lecture 4 — API Specification & OpenAPI

## 1. Petstore OpenAPI lint

File: `petstore.yml`

![Redocly lint petstore](<Screenshot 2026-10-07 at 15.17.31.png>)

## 2. Tasks API (5 endpoints + Swagger UI)

- Spec OpenAPI 3.0.3: `tasks-api.yaml` (`GET /tasks`, `POST /tasks`, `GET /tasks/{taskId}`, `PATCH /tasks/{taskId}`, `DELETE /tasks/{taskId}`)
- Flask app: `app.py` phục vụ `/openapi.json`, `/docs` (Swagger UI), và 5 endpoint `/v1/tasks`.

### Chạy local

```sh
pip install -r requirements.txt
npx --yes @redocly/cli lint tasks-api.yaml
python3 app.py
```

Mở trình duyệt tại `http://localhost:5000/docs` để xem Swagger UI và thử gọi API.

### Hai quyết định thiết kế

1. Tách `CreateTaskInput` và `UpdateTaskInput` khỏi `Task` để `id` luôn do server sinh (UUID), tránh client tự ghi đè `id` khi tạo hoặc cập nhật.
2. Dùng `PATCH` cho cập nhật một phần (`status`, `priority`, `dueDate`...) thay vì `PUT` để tránh vô tình xoá các trường không gửi kèm.

### Minh chứng Terminal

![Lint OpenAPI và test Tasks API](evidence/tasks-api-terminal.png)
