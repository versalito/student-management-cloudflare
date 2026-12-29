-- Đối soát CHỈ ĐỌC: lớp/ca/lịch/ghi danh/đơn giá sau bản sửa 2026-12-29.
-- Không xoá, không cập nhật dữ liệu. Chạy trong SQL Editor; giao dịch read only
-- làm PostgreSQL từ chối mọi lệnh ghi lỡ dán thêm vào file.
-- Mỗi truy vấn trả về danh sách cần quản trị xem xét; sửa thủ công qua giao diện.

begin transaction read only;

-- 1. Lớp đang hoạt động trùng tên (thường do bấm tạo lại khi mất phản hồi).
select lower(btrim(c.name)) as ten_lop, count(*) as so_lop,
       string_agg(c.id || ' (' || c.status || ', tạo ' || to_char(c.created_at, 'YYYY-MM-DD HH24:MI') || ')', '; ' order by c.created_at) as cac_lop
from public.classes c
where c.status <> 'Đã kết thúc'
group by lower(btrim(c.name))
having count(*) > 1
order by so_lop desc;

-- 2. Lớp đang hoạt động chưa có ca nào (lớp cũ chưa tách ca hoặc tạo lớp lỗi ở bước ghi ca).
select c.id, c.name, c.status, c.teacher_id, c.schedule_days, c.start_time, c.end_time
from public.classes c
where c.status <> 'Đã kết thúc'
  and not exists (select 1 from public.class_sections s where s.class_id = c.id)
order by c.id;

-- 3. Ca đang mở của lớp đang mở nhưng không có buổi nào từ hôm nay (thiếu lịch).
select s.class_id, c.name as ten_lop, s.id as ma_ca, s.name as ten_ca, s.teacher_id,
       s.schedule_days, s.start_time, s.end_time
from public.class_sections s
join public.classes c on c.id = s.class_id
where s.is_active and c.status = 'Đang mở'
  and not exists (
    select 1 from public.schedule_slots sl
    where sl.section_id = s.id and sl.date >= current_date and sl.status <> 'Đã hủy')
order by s.class_id, s.id;

-- 4. Học viên ghi danh lớp nhưng không thuộc ca nào của lớp có ca (đăng ký thiếu ca).
select cs.class_id, c.name as ten_lop, cs.student_id, st.name as ten_hoc_vien, cs.enrolled_at
from public.class_students cs
join public.classes c on c.id = cs.class_id
left join public.students st on st.id = cs.student_id
where exists (select 1 from public.class_sections s where s.class_id = cs.class_id)
  and not exists (
    select 1 from public.class_section_students css
    join public.class_sections s on s.id = css.section_id
    where s.class_id = cs.class_id and css.student_id = cs.student_id)
order by cs.class_id, cs.student_id;

-- 5. Ngược lại: thuộc ca nhưng thiếu dòng ghi danh lớp.
select s.class_id, css.section_id, css.student_id
from public.class_section_students css
join public.class_sections s on s.id = css.section_id
where not exists (
  select 1 from public.class_students cs where cs.class_id = s.class_id and cs.student_id = css.student_id)
order by s.class_id, css.student_id;

-- 6. Một học viên có hai ca cùng thứ trong cùng lớp (vi phạm "một ca mỗi thứ").
with days as (
  select s.class_id, css.student_id, css.section_id,
         unnest(case when cardinality(css.schedule_days) > 0 then css.schedule_days else s.schedule_days end) as thu
  from public.class_section_students css
  join public.class_sections s on s.id = css.section_id
  where s.is_active
)
select class_id, student_id, thu, string_agg(section_id, ', ') as cac_ca
from days
group by class_id, student_id, thu
having count(*) > 1
order by class_id, student_id, thu;

-- 7. Hai ca khác mã cùng lớp, cùng giáo viên, trùng thứ và giao giờ (nguy cơ tính công hai lần).
select a.class_id, a.teacher_id, a.id as ca_a, b.id as ca_b,
       a.start_time || '-' || a.end_time as gio_a, b.start_time || '-' || b.end_time as gio_b,
       array(select unnest(a.schedule_days) intersect select unnest(b.schedule_days)) as thu_trung
from public.class_sections a
join public.class_sections b on b.class_id = a.class_id and b.teacher_id = a.teacher_id and a.id < b.id
where a.is_active and b.is_active
  and a.schedule_days && b.schedule_days
  and a.start_time < b.end_time and b.start_time < a.end_time
order by a.class_id, a.teacher_id;

-- 8. Buổi đã hoàn thành của cùng giáo viên, cùng lớp, cùng ngày bị chồng giờ.
--    `trung_hoan_toan` = đúng cùng giờ (ứng dụng chỉ tính một lần); còn lại vẫn tính cả hai, cần kiểm tra.
select a.teacher_id, a.class_id, a.date, a.id as buoi_a, b.id as buoi_b,
       a.start_time || '-' || a.end_time as gio_a, b.start_time || '-' || b.end_time as gio_b,
       (a.start_time = b.start_time and a.end_time = b.end_time) as trung_hoan_toan
from public.schedule_slots a
join public.schedule_slots b on b.teacher_id = a.teacher_id and b.class_id = a.class_id
  and b.date = a.date and a.id < b.id
where a.status = 'Đã hoàn thành' and b.status = 'Đã hoàn thành'
  and a.start_time < b.end_time and b.start_time < a.end_time
order by a.date desc, a.teacher_id;

-- 9. Chênh lệch đơn giá: hai trường giá khác nhau hoặc chưa có rate_per_session.
--    Ứng dụng dùng rate_per_session (nếu > 0), không tự ghi đè hourly_rate.
--    Quản trị mở hồ sơ giáo viên và lưu lại đúng đơn giá đ/ca để thống nhất.
select t.id, t.name, t.rate_per_session, t.hourly_rate,
       case
         when coalesce(t.rate_per_session, 0) <= 0 and coalesce(t.hourly_rate, 0) <= 0 then 'Chưa có đơn giá (dùng mặc định 250.000)'
         when coalesce(t.rate_per_session, 0) <= 0 then 'Thiếu rate_per_session (đang dùng hourly_rate)'
         else 'Hai mức khác nhau (đang dùng rate_per_session)'
       end as tinh_trang
from public.teachers t
where coalesce(t.rate_per_session, 0) <= 0
   or (t.hourly_rate > 0 and t.rate_per_session <> t.hourly_rate)
order by t.id;

-- 10. Kỳ lương: số tiền không khớp số buổi × đơn giá đã lưu (kỳ cũ tính theo giờ),
--     và kỳ chưa chốt có buổi hoàn thành khác số đã lưu. Chỉ để đối chiếu, không sửa.
select p.id, p.teacher_id, p.month, p.status, p.total_slots, p.hourly_rate, p.gross_salary,
       p.total_slots * p.hourly_rate as so_buoi_x_don_gia,
       (select count(*) from public.schedule_slots sl
         where sl.teacher_id = p.teacher_id and sl.status = 'Đã hoàn thành'
           and sl.date >= to_date(p.month || '-01', 'YYYY-MM-DD')
           and sl.date < (to_date(p.month || '-01', 'YYYY-MM-DD') + interval '1 month')) as buoi_hoan_thanh_hien_tai
from public.teacher_payroll_periods p
where p.gross_salary <> p.total_slots * p.hourly_rate
   or (p.status = 'Tạm tính' and p.total_slots <> (
       select count(*) from public.schedule_slots sl
       where sl.teacher_id = p.teacher_id and sl.status = 'Đã hoàn thành'
         and sl.date >= to_date(p.month || '-01', 'YYYY-MM-DD')
         and sl.date < (to_date(p.month || '-01', 'YYYY-MM-DD') + interval '1 month')))
order by p.month desc, p.teacher_id;

-- 11. Buổi trùng của cùng ca trong cùng ngày (sinh lịch lặp khi đọc thiếu trang).
select section_id, date, count(*) as so_buoi, string_agg(id || ':' || status, ', ') as cac_buoi
from public.schedule_slots
where section_id is not null and status <> 'Đã hủy'
group by section_id, date
having count(*) > 1
order by date desc;

-- 12. Học viên có thể bị tạo hai tài khoản (cùng SĐT và họ tên).
select s.phone, lower(btrim(s.name)) as ho_ten, count(*) as so_ho_so,
       string_agg(s.id, ', ' order by s.created_at) as cac_ma
from public.students s
where coalesce(btrim(s.phone), '') not in ('', '0900000000')
group by s.phone, lower(btrim(s.name))
having count(*) > 1;

rollback;
