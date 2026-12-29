# Kiểm tra lịch học và điểm danh theo ca

## Quy tắc vận hành

- Trong **Lớp học của tôi**, mỗi thứ chọn một ca đang mở của lớp hoặc **Không học**. Để bỏ cả lớp, chọn **Rời lớp** và xác nhận. Lịch sử điểm danh được giữ lại. Buổi lẻ có quy trình hủy riêng.
- **Đổi ca theo ngày** thay lịch hằng tuần. Đổi ca từ **Tổng quan** chỉ thay một buổi trong cùng lớp và cùng ngày.
- Thời khóa biểu lấy tên lớp và giờ thực tế từ máy chủ. Với buổi cũ không có mã ca, hệ thống dùng mã khung giờ và thứ đã chọn nếu có. Buổi không có cả hai mã dùng danh sách chung của lớp.
- Giờ Việt Nam do máy chủ xác định. Hệ thống mở điểm danh 10 phút trước ca và cho phép đến hết phút kết thúc. Sau 30 phút kể từ giờ bắt đầu, học viên tự điểm danh được ghi nhận đi muộn.
- Sổ điểm danh phân biệt chưa điểm danh và vắng. Lịch sử học viên chỉ bổ sung dòng chưa điểm danh của hôm nay. Các ngày trước chỉ hiển thị bản ghi thực tế để tránh suy diễn chuyên cần từ lịch hiện tại.
- Khi tab hiển thị, sổ và trạng thái điểm danh tải lại khi nhận tín hiệu Realtime. Nếu mất kết nối trực tiếp, hai chức năng này kiểm tra mỗi 15 giây. Danh mục lớp và lịch dạy của giáo viên cập nhật mỗi phút. Khi quay lại tab, dữ liệu được tải lại. Lỗi đồng bộ sẽ hiện cảnh báo.
- Giáo viên và quản trị viên chỉ lưu những dòng đã chỉnh sửa. Không thao tác đồng thời trên cùng một bản ghi hoặc cùng một lịch đăng ký từ hai thiết bị.

## Phân lớp từ trang quản trị

- **Phân lớp học viên** và form **Thêm học viên** dùng danh mục lớp và ca thật, tải lại khi mở và sau mỗi lần lưu. Mỗi ca hiện mã lớp, mã ca, giáo viên, thứ, giờ và sĩ số. Lịch tuần xem trước tô đỏ ca trùng giờ với lớp khác.
- Mỗi thứ chọn một ca trong lớp. **Rời ca** chỉ bỏ ca đó; rời ca cuối cùng hoặc **Rời lớp** cần xác nhận. Lớp nhiều ca không còn tự xếp vào ca đầu tiên.
- Tạo học viên kèm lớp: dữ liệu ca được kiểm tra trước khi tạo tài khoản. Nếu tài khoản đã tạo mà gán ca lỗi, hộp bàn giao liệt kê lớp lỗi và nút gán lại trên chính hồ sơ đó. Gửi lại form với cùng họ tên và số điện thoại sẽ mở hồ sơ cũ thay vì tạo tài khoản mới.
- Tạo lớp trùng tên với lớp đang hoạt động cần xác nhận. Nếu lớp đã lưu nhưng ghi ca hoặc sinh lịch lỗi, thông báo nêu mã lớp; mở lớp đó để thêm ca hoặc dùng **Lên lịch nhanh** (chạy lại không tạo trùng buổi).
- Hai ca khác giáo viên trong cùng lớp được dạy song song. Hai ca cùng giáo viên trùng thứ và giờ trong cùng lớp bị chặn để không tính công hai lần. Quy tắc giữa các lớp khác nhau giữ nguyên.

## Đơn giá giáo viên

- Đơn giá nhập ở hồ sơ giáo viên là **đ/ca** (`ratePerSession`). Sổ chi phí, bảng công, bảng lương và tổng quan giáo viên dùng cùng giá này; `hourlyRate` chỉ còn là trường cũ.
- Chỉ buổi **Đã hoàn thành** được tính. Bản sao cùng giáo viên, cùng lớp, đúng cùng giờ chỉ tính một lần; buổi chồng một phần giờ vẫn tính và được đánh dấu để kiểm tra.
- Kỳ lương **Đã chốt/Đã thanh toán** giữ nguyên số buổi, đơn giá và số tiền. Kỳ chưa chốt tính lại toàn bộ theo đơn giá hiện tại, kể cả buổi trước ngày đổi giá: chốt kỳ trước khi đổi giá nếu cần giữ giá cũ.
- Đối soát chỉ đọc: [audit_2026-12-29_reconcile_readonly.sql](../supabase/audit_2026-12-29_reconcile_readonly.sql).

## Kiểm tra hồi quy với dữ liệu thử nghiệm

1. Tạo một lớp có hai ca sáng và chiều vào thứ Hai và thứ Tư. Ghi danh học viên vào sáng thứ Hai và chiều thứ Tư. Kiểm tra tên lớp, giờ và danh sách học viên ở từng ca.
2. Chuyển thứ Tư sang sáng. Kiểm tra thứ Hai giữ nguyên. Thử đổi một buổi từ Tổng quan và xác nhận tuần kế tiếp không đổi.
3. Mở sổ điểm danh và trang học viên trên hai tab. Khi ca mở, điểm danh ở trang học viên. Kiểm tra trạng thái và giờ ở các trang khác. Gửi lặp lại phải chỉ có một bản ghi.
4. Trong lúc giáo viên đang sửa một dòng, cho học viên khác điểm danh. Kiểm tra dòng mới được cập nhật và bản nháp vẫn còn. Lưu rồi kiểm tra cả hai dòng.
5. Hủy hộp thoại rời lớp rồi mở lại và xác nhận. Kiểm tra lịch cố định biến mất và lịch sử đã ghi vẫn còn.

## Phụ thuộc dữ liệu

Dùng các bảng hiện có trong dự án. Cần có cột class_section_students.schedule_days, bảng student_slot_swaps, bảng student_session_bookings và ràng buộc duy nhất trên cặp mã buổi và mã học viên trong attendance_records. Khi đã áp dụng [migration giao dịch](../supabase/migration_20261219_schedule_checkin.sql), việc lưu lịch theo thứ và việc tự điểm danh kèm trừ buổi đều dùng giao dịch riêng cho từng thao tác. Nếu chưa có hàm mới, ứng dụng vẫn dùng cơ chế ghi cũ. Xem [hướng dẫn vận hành](portal-performance.md).
