# Staging miniTA

## Chạy trên máy hiện tại

Dùng cùng bộ Compose để diễn tập deploy ngay trên máy đang có Docker. Bộ này có
database và thư mục CV riêng. Caddy phục vụ frontend production và chuyển
`/api` tới FastAPI trên cùng origin. PostgreSQL và FastAPI chỉ dùng mạng Compose.
Matching và tracking email chạy nền. Mailpit nhận email thử qua SMTP nội bộ.

Tạo `.env.staging` từ [.env.staging.example](../.env.staging.example) một lần.
PowerShell và các công cụ Windows có thể sao chép bằng `Copy-Item .env.staging.example .env.staging`.
Sau đó chạy từ thư mục gốc của repo.

```sh
docker compose --env-file .env.staging -f compose.staging.yml up -d --build --wait
docker compose --env-file .env.staging -f compose.staging.yml exec -T api python -m app.seed
```

Migration tự chạy trước khi API khởi động. Seed tạo hồ sơ cấu hình job và tài
khoản hư cấu. Với cấu hình local mặc định, có thể đăng nhập bằng
`recruiter@minita.local` hoặc `hm.backend@minita.local`, mật khẩu
`Password123!`.

- Frontend và API qua Caddy ở [http://127.0.0.1:58180](http://127.0.0.1:58180).
- [API readiness](http://127.0.0.1:58180/api/ready) xác nhận kết nối PostgreSQL.
- [Mailpit](http://127.0.0.1:58225) nhận email khi Candidate nộp CV mới.

Dùng lệnh dưới đây khi muốn dừng sau khi diễn tập. Các volume dữ liệu được giữ.

```sh
docker compose --env-file .env.staging -f compose.staging.yml stop
```

## Bật AI rubric bằng Gemini

URL tương thích Chat Completions và model `gemini-3.1-flash-lite` đã nằm trong
mẫu. Dán key từ Google AI Studio vào `AI_RUBRIC_API_KEY` trong
`.env.staging`, file được Git bỏ qua. Sau đó áp dụng lại dịch vụ API.

```sh
docker compose --env-file .env.staging -f compose.staging.yml up -d --no-deps api
```

API tạo nháp dùng JD và hướng dẫn rubric. Với key trống, API trả thông báo để
tiếp tục bằng rubric thủ công. Dùng JD hư cấu với project free tier của Gemini.
Xem [bảng giá và cách Google dùng dữ liệu](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-lite).

Để kiểm tra nhà cung cấp, dùng `POST /api/jobs/{jobId}/rubric/ai-draft` trên
job Draft, với cookie Recruiter, `X-CSRF-Token` và body
`{ "jobDescription": "<JD thử>" }`. Xem [contract API](pa5-backend-contract.md).
Trên frontend thật, mở một job Draft rồi chọn **Edit rubric** hoặc
**Create rubric**, sau đó chọn **Draft with AI assistant**. Kiểm tra JD,
tạo nháp và sửa tiêu chí trước khi lưu. Duyệt rubric là thao tác riêng sau
khi lưu và tổng trọng số đạt 100%. Nếu Gemini gặp lỗi, dùng **Open the
manual editor** hoặc thử lại từ cùng JD.

## Khi cần URL HTTPS cho giảng viên

**Demo ngắn từ máy hiện tại.** Có thể dùng
[Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
trỏ vào `http://127.0.0.1:58180`. URL HTTPS tạm chỉ tồn tại khi tunnel chạy.
Sau khi biết URL, dùng URL đó cho `STAGING_ORIGIN`, đặt
`APP_ENV=staging` và thêm `/candidate/tracking` vào `TRACKING_PAGE_URL`.
Mailpit vẫn mở cục bộ để người chạy demo đọc email thử.

**Staging có URL ổn định.** Dùng cùng bộ Compose trên máy Linux, trỏ DNS về máy
đó rồi đặt `STAGING_SITE` thành hostname, `STAGING_HTTP_BIND=80`,
`STAGING_HTTPS_BIND=443` và `APP_ENV=staging`. Đặt `STAGING_ORIGIN` và
`TRACKING_PAGE_URL` theo URL HTTPS. Caddy sẽ cấp chứng chỉ khi hostname và
port đã sẵn sàng. [Điều kiện cấp chứng chỉ tự động](https://caddyserver.com/docs/automatic-https#hostname-requirements)

Trước lần seed đầu tiên trên một staging công khai, dùng database staging mới,
mật khẩu PostgreSQL riêng gồm các ký tự an toàn cho URL và đặt
`DEMO_SEED_PASSWORD` thành mật khẩu demo riêng. Lệnh seed giữ mật khẩu đã có
trong database, nên dùng lại volume rehearsal sẽ giữ cả mật khẩu rehearsal.
Giữ Mailpit trên loopback. Khi có SMTP thử đã xác minh, điền nhóm biến
`SMTP_*` để chuyển từ Mailpit sang gửi thử bên ngoài.

Ghi SHA của build đã deploy. Trước khi nghiệm thu, chạy lại luồng Candidate
đến lúc thấy official status mới, kiểm quyền tải CV và lưu bằng chứng backup
cũng như restore PostgreSQL cùng private CV.
