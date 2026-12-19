# Hiệu năng cổng học tập

## Kết quả kiểm tra cục bộ

So với `72aa867`, dùng cùng bộ dữ liệu mẫu và đo dung lượng JSON trước khi nén. Chỉ tính các yêu cầu lấy dữ liệu của chức năng được nêu. Xác thực, thông báo, kết nối Realtime, bộ theo dõi ca đang mở của nhân viên và chấm công giáo viên được tính riêng. Khi mở Lớp học, trạng thái có thể điểm danh vẫn lấy qua một yêu cầu riêng ở cả hai phiên bản.

| Chức năng | Yêu cầu trước → sau | Số byte trước → sau |
|---|---:|---:|
| Tổng quan học viên kèm trạng thái ca | 5 → 2 | 2.499 → 256 |
| Danh mục lớp học của tôi | 5 → 1 | 20.567 → 12.551 |
| Sổ quản trị ngày 07/09/2026, 15 ca | 18 → 1 | 168.982 → 65.697 |
| Thống kê quản trị | 6 → 1 | 158.164 → 2.545 |
| Thống kê giáo viên | 4 → 1 | 15.842 → 2.137 |

Thống kê quản trị và giáo viên dùng đồng hồ thử nghiệm lúc 07 giờ ngày 07/09/2026 tại Việt Nam. Kích thước thay đổi theo dữ liệu, số ca hiện tại và lịch sử. Số lần gọi từ trình duyệt không đại diện cho số truy vấn Supabase.

Trên Next.js cục bộ với DATA_SOURCE=local, 5 đợt tải sổ với 20 yêu cầu đồng thời mỗi đợt đều trả đủ 209 dòng. Phân vị 95 là 28,5 ms. Đo tuần tự với `./scripts/perf-probe.sh http://127.0.0.1:3112 20 800 2026-09-07` để kiểm tra 10 API bằng tài khoản quản trị mẫu. Số đo này không dự báo độ trễ khi dùng cơ sở dữ liệu thật.

## Cập nhật và dữ liệu

- `/api/live` chỉ trả cấu hình công khai và tên kênh cho phiên đã đăng nhập. `LiveUpdates` gửi tín hiệu rỗng. `portalLive` gộp tín hiệu và truy vấn lại API theo quyền của người dùng. Máy chủ vẫn quyết định khung giờ, trạng thái và quyền ghi.
- Khi mất kết nối Realtime, sổ và trạng thái ca kiểm tra lại mỗi 15 giây ở tab đang hiển thị. Khi đã kết nối, hệ thống vẫn đối soát định kỳ khoảng mỗi phút. Lịch sử và danh mục lớp làm mới mỗi phút. Chuyển lại tab hoặc khôi phục mạng sẽ yêu cầu dữ liệu mới.
- Dữ liệu hiển thị được giữ tối đa 30 giây để hiển thị lại trong lúc tải. Sổ và trạng thái ca không dùng bộ nhớ này. Bộ lọc, vị trí cuộn và dữ liệu tạm chỉ nằm trong tab và được xóa khi đổi tài khoản. Biểu tượng màn hình chính mở ứng dụng trực tuyến. Không lưu hồ sơ hoặc sổ điểm danh để dùng ngoại tuyến.
- Lịch sử tải 25 bản ghi mỗi trang. Trang đầu hiển thị thêm ca chưa điểm danh trong ngày. Các dòng này không cộng vào số buổi vắng.

## Cơ sở dữ liệu

Áp dụng [migration lịch và điểm danh](../supabase/migration_20261219_schedule_checkin.sql) sau các migration ca học, buổi lẻ và chỉ mục tháng 11. Phần cuối tệp có lệnh hoàn tác. Triển khai Worker không tự chạy SQL. Hai hàm chỉ cấp quyền cho service_role. Khi PostgREST trả PGRST202 do chưa có hàm, ứng dụng dùng đường ghi đã có. Lỗi khác không được thử ghi lần hai. Kiểm tra xung đột lịch, gửi điểm danh lặp, học phí, buổi lẻ và hoàn tác trên môi trường thử trước khi áp dụng lên dữ liệu thật.
