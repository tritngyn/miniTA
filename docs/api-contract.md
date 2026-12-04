# miniTA PA5 — API Contract (Target Specification)

> Tài liệu này là **contract mục tiêu** cho luồng PA5 để frontend (Vân Anh) và backend (Triết, Nghi, Mẫn) thống nhất trước khi ghép từng đợt. Contract này tách biệt với `/openapi.json` sinh tự động từ code đang chạy (hiện mới có `system` và `GET /api/public/jobs/{slug}`).

---

## 1. Quy ước chung

- **Base URL:** `/api` (cùng origin với frontend khi deploy qua HTTPS).
- **Auth & Session (Staff):**
  - Cookie `HttpOnly`, `SameSite=Lax` (và `Secure` trên HTTPS), do server cấp và revoke.
  - Hết hạn sau **30 phút không hoạt động**.
  - Mọi mutation của staff (`POST`, `PUT`, `PATCH`, `DELETE`) kiểm CSRF token (header `X-CSRF-Token` khớp token phiên).
  - `userId`, `role` (`Recruiter` | `HiringManager`) và danh sách job được giao chỉ đọc từ server.
- **Mã trạng thái HTTP:**
  - `200 OK` / `201 Created`: Thành công.
  - `401 Unauthorized`: Thiếu hoặc hết phiên staff.
  - `403 Forbidden`: Đã đăng nhập nhưng không đủ quyền hoặc ngoài scope job/status.
  - `404 Not Found`: Không tìm thấy bản ghi (hoặc job `Draft` truy cập qua public slug).
  - `409 Conflict`: Xung đột nghiệp vụ (trùng email active trên cùng job, trạng thái job/hồ sơ đã thay đổi trước khi thao tác, rubric chưa đạt điều kiện publish).
  - `422 Unprocessable Entity`: Lỗi validation dữ liệu đầu vào hoặc file PDF không hợp lệ.
- **Format lỗi thống nhất:**

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Request validation failed.",
  "fieldErrors": {
    "email": "Must be a valid email address."
  }
}
```

---

## 2. Staff Auth & Session (Lượt 2 — Nghi)

### `POST /api/auth/login`
- **Role:** Public (Staff)
- **Request:**
```json
{
  "email": "recruiter@minita.local",
  "password": "Password123!"
}
```
- **Response `200`:** Set session cookie + trả về:
```json
{
  "user": {
    "id": "usr_01",
    "name": "Minh Anh",
    "email": "recruiter@minita.local",
    "role": "Recruiter"
  },
  "csrfToken": "csrf_abc123"
}
```
- **Errors:** `401 INVALID_CREDENTIALS`, `422 VALIDATION_ERROR`.

### `GET /api/auth/session`
- **Role:** Staff (`Recruiter`, `HiringManager`)
- **Response `200`:**
```json
{
  "user": {
    "id": "usr_01",
    "name": "Minh Anh",
    "email": "recruiter@minita.local",
    "role": "Recruiter"
  },
  "csrfToken": "csrf_abc123"
}
```
- **Errors:** `401 UNAUTHORIZED`.

### `POST /api/auth/logout`
- **Role:** Staff (kèm CSRF)
- **Response `200`:** `{ "ok": true }`

---

## 3. Jobs & Rubric (Lượt 2 & 5 — Triết)

### `GET /api/jobs` & `POST /api/jobs`
- **Role:** `Recruiter` (HM chỉ thấy job được giao nếu cần ở inbox).
- **Create Request (`POST`):** `{ "title": "Backend Engineer", "description": "..." }`
- **Response `201`:** Job ở trạng thái `Draft`.

### `POST /api/jobs/{jobId}/publish`
- **Role:** `Recruiter`
- **Rule:** Yêu cầu `title`, `description`, và rubric `Approved` có trọng số dương, tổng chính xác `100.00`. Sau publish, JD, rubric và assignment cố định.
- **Response `200`:**
```json
{
  "id": "job_01",
  "slug": "backend-engineer-2026",
  "status": "Published",
  "publicUrl": "/jobs/backend-engineer-2026",
  "publishedAt": "2026-12-05T10:00:00Z"
}
```
- **Errors:** `401`, `403`, `404`, `409 JOB_NOT_READY_TO_PUBLISH`.

### `POST /api/jobs/{jobId}/close`
- **Role:** `Recruiter` (Lượt 5)
- **Rule:** Chuyển job sang `Closed`, dừng nhận hồ sơ mới; hồ sơ cũ tiếp tục review và tracking.
- **Response `200`:** `{ "id": "job_01", "status": "Closed" }`.

---

## 4. Public Job & Candidate Application

### `GET /api/public/jobs/{slug}` *(Đợt 1 — đã triển khai)*
- **Role:** Public (Candidate)
- **Rule:**
  - Job `Published` hoặc `Closed` → `200` với trạng thái tương ứng (`Published` | `Closed`) và chỉ gồm thông tin công khai cho Candidate.
  - Job `Draft` hoặc slug không tồn tại → `404 JOB_NOT_FOUND`.
- **Response `200`:**
```json
{
  "id": "job_01",
  "slug": "backend-engineer-2026",
  "title": "Backend Engineer (Python / FastAPI)",
  "department": "Engineering",
  "location": "Ho Chi Minh City (Hybrid)",
  "employmentType": "Full-time",
  "status": "Published",
  "description": "...",
  "screeningQuestions": [
    {
      "id": "sq_01",
      "prompt": "Bạn có bao nhiêu năm kinh nghiệm làm việc với Python và SQL?",
      "isRequired": true,
      "displayOrder": 1
    }
  ]
}
```
- **Error `404`:**
```json
{
  "code": "JOB_NOT_FOUND",
  "message": "Public job was not found.",
  "fieldErrors": {}
}
```

### `POST /api/public/jobs/{slug}/applications` *(Lượt 3 — Nghi)*
- **Role:** Public (Candidate)
- **Content-Type:** `multipart/form-data`
  - `fullName`, `email`, `phone`, `consent` (`true`), `answers` (JSON array `{ questionId, answer }`), `cv` (1 file PDF đọc được, có selectable text, tối đa **5.000.000 byte**).
- **Response `201`:**
```json
{
  "applicationId": "app_01",
  "referenceCode": "APP-2026-0001",
  "emailDeliveryStatus": "Queued"
}
```
- **Errors:** `404 JOB_NOT_FOUND`, `409 JOB_CLOSED` / `DUPLICATE_ACTIVE_APPLICATION`, `422 INVALID_PDF` / `VALIDATION_ERROR`.

---

## 5. Review, Inbox, Detail & Status (Lượt 4 & 5 — Mẫn & Triết)

### `GET /api/applications`
- **Role:** `Recruiter` (toàn bộ), `HiringManager` (chỉ hồ sơ `Shortlisted` thuộc job được giao).
- **Query:** `jobId`, `status`, `q`, `sort`, `page`, `pageSize`.

### `GET /api/applications/{applicationId}`
- **Role:** `Recruiter` | `HiringManager` (kiểm scope từng request).
- **Response `200`:** Trả thông tin hồ sơ, screening answers, matching (`Pending` | `Completed` | `Failed`), notes/scorecards theo quyền, và:
  - `allowedActions`: danh sách action UI được phép hiển thị (`["update_status", "add_note", "submit_scorecard", "resend_email", "download_cv"]`).
  - `allowedNextStatuses`: các đích status hợp lệ từ trạng thái hiện tại.

### `POST /api/applications/{applicationId}/status`
- **Role:** `Recruiter`
- **Request:**
```json
{
  "expectedCurrentStatus": "Applied",
  "nextStatus": "Under Review",
  "reason": "Đạt yêu cầu sàng lọc ban đầu"
}
```
- **Rule:** `Applied -> Under Review -> Shortlisted -> Hired`, cho chuyển sang `Rejected` từ 3 trạng thái đang xử lý. `Hired` và `Rejected` là trạng thái kết thúc.
- **Errors:** `403`, `404`, `409 STATUS_CONFLICT` / `INVALID_STATUS_TRANSITION`.

---

## 6. Candidate Tracking Portal (Lượt 4 & 5 — Nghi)

- Token ngẫu nhiên ≥ 128 bit, lưu dạng hash, hết hạn sau **72 giờ**.
- `POST /api/public/tracking/view` — Body: `{ "token": "..." }` → trả về thông tin liên hệ snapshot đã nộp và `officialStatus` (không lộ dữ liệu review nội bộ).
- `POST /api/public/tracking/request-replacement` — Body: `{ "email": "...", "jobSlug": "..." }` → phản hồi đồng nhất, gửi challenge 15 phút nếu khớp.
- `POST /api/public/tracking/confirm-replacement` — Body: `{ "challengeToken": "..." }` → lên lịch cấp link tracking mới.

### F05 initial delivery and tracking

- `POST /api/public/tracking/view` returns `referenceCode`, `fullName`, `email`, `phone`, and `officialStatus`. Invalid or revoked links return `404 INVALID_TRACKING_LINK`. Links at or beyond the 72-hour expiry return `410 TRACKING_LINK_EXPIRED`.
- The email link uses `#token=…`. The Candidate page extracts the fragment and sends the token in the JSON body. Local Compose targets the API's minimal tracking page until the Candidate UI is integrated.
- `GET /api/applications/{applicationId}/email-delivery` requires a Recruiter session and returns only `emailDeliveryStatus` (`Queued`, `Sent`, or `Failed`).
