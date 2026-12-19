-- Sau setup.sql, các migration ca học, schedule_days, buổi lẻ và chỉ mục 20261105.
-- Không có bảng mới. Worker dùng service_role, RPC không cấp quyền cho trình duyệt.
begin;

create index if not exists idx_slots_section_date on public.schedule_slots(section_id, date);
create index if not exists idx_attendance_date_id on public.attendance_records(date, id);
create index if not exists idx_active_swaps_date_student on public.student_slot_swaps(swap_date, student_id)
  where status = 'ACTIVE';
create index if not exists idx_invoice_available_sessions on public.tuition_invoices(student_id, due_date, id)
  where status <> 'Đã hủy' and session_count > 0 and coalesce(used_sessions, 0) < session_count;

create or replace function public.save_student_schedule(
  p_class_id text, p_student_id text, p_was_enrolled boolean, p_previous jsonb, p_desired jsonb
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  prior jsonb;
  current_membership boolean;
begin
  -- Ghi danh và điểm danh cùng một học viên phải chờ nhau.
  perform 1 from public.students where id = p_student_id for update;
  if not found then raise exception 'Không tìm thấy học viên'; end if;
  if jsonb_typeof(p_desired) is distinct from 'array' or jsonb_typeof(p_previous) is distinct from 'array'
    then raise exception 'Lịch không hợp lệ'; end if;
  perform 1 from public.classes where id = p_class_id
    and (jsonb_array_length(p_desired) = 0 or status <> 'Đã kết thúc') for share;
  if not found then raise exception 'Lớp không còn khả dụng' using errcode = '40001'; end if;

  select exists(select 1 from public.class_students where class_id = p_class_id and student_id = p_student_id)
    into current_membership;
  select coalesce(jsonb_agg(jsonb_build_object('sectionId', css.section_id, 'scheduleDays', css.schedule_days)), '[]')
    into prior from public.class_section_students css
    join public.class_sections s on s.id = css.section_id
    where s.class_id = p_class_id and css.student_id = p_student_id;
  if current_membership is distinct from p_was_enrolled
      or not (prior @> p_previous and prior <@ p_previous) then
    raise exception 'Lịch đã thay đổi, vui lòng tải lại trước khi lưu.' using errcode = '40001';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_desired) as d("sectionId" text, "scheduleDays" integer[])
    left join public.class_sections s on s.id = d."sectionId" and s.class_id = p_class_id
    where s.id is null or d."scheduleDays" is null
       or (not s.is_active and not (prior @> jsonb_build_array(jsonb_build_object('sectionId', s.id))))
  ) then raise exception 'Ca học không hợp lệ'; end if;

  insert into public.class_section_students(section_id, student_id, schedule_days)
    select d."sectionId", p_student_id, d."scheduleDays"
    from jsonb_to_recordset(p_desired) as d("sectionId" text, "scheduleDays" integer[])
    on conflict (section_id, student_id) do update set schedule_days = excluded.schedule_days;
  delete from public.class_section_students css using public.class_sections s
    where css.section_id = s.id and css.student_id = p_student_id and s.class_id = p_class_id
      and not exists (select 1 from jsonb_array_elements(p_desired) d where d->>'sectionId' = s.id);
  if jsonb_array_length(p_desired) > 0 then
    insert into public.class_students(class_id, student_id) values (p_class_id, p_student_id)
      on conflict (class_id, student_id) do nothing;
  else
    delete from public.class_students where class_id = p_class_id and student_id = p_student_id;
  end if;
end;
$$;

-- API kiểm tra lịch cá nhân và cửa sổ điểm danh trước khi gọi.
create or replace function public.checkin_student_session(p_record jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  r public.attendance_records%rowtype;
  invoice_id text;
begin
  r := jsonb_populate_record(null::public.attendance_records, p_record);
  if r.status not in ('Có mặt', 'Đi muộn') or r.method is distinct from 'STUDENT_QUICK'
     or r.updated_by is distinct from r.student_id then raise exception 'Điểm danh không hợp lệ'; end if;
  perform 1 from public.students where id = r.student_id for update;
  if not found then raise exception 'Không tìm thấy học viên'; end if;
  perform 1 from public.schedule_slots s join public.classes c on c.id = s.class_id
    where s.id = r.schedule_slot_id and s.class_id = r.class_id and s.date = r.date
    and s.status = 'Đã lên lịch' and c.status <> 'Đã kết thúc' for share;
  if not found then raise exception 'Buổi học không còn khả dụng' using errcode = '40001'; end if;

  -- Kiểm tra lại sau khi giữ khóa học viên, đề phòng vừa rời lớp hoặc đổi ca.
  -- Buổi lẻ độc lập với ghi danh. Buổi đổi ca tính theo ca gốc cùng ngày.
  if not exists (
    select 1 from public.student_session_bookings
    where slot_id = r.schedule_slot_id and student_id = r.student_id and status in ('Đã đăng ký', 'Đã học')
  ) and not exists (
    select 1 from public.schedule_slots origin
    where origin.class_id = r.class_id and origin.date = r.date
      and origin.status not in ('Đã hủy', 'Đổi lịch')
      and not exists (
        select 1 from public.student_slot_swaps where from_slot_id = r.schedule_slot_id
          and student_id = r.student_id and swap_date = r.date and status = 'ACTIVE'
      )
      and (origin.id = r.schedule_slot_id or origin.id in (
        select from_slot_id from public.student_slot_swaps
        where to_slot_id = r.schedule_slot_id and student_id = r.student_id
          and swap_date = r.date and status = 'ACTIVE'
      ))
      and (
        (origin.section_id is null and exists (
          select 1 from public.class_students where student_id = r.student_id and class_id = r.class_id
        ) and (origin.shift_id is null or not exists (
          select 1 from public.class_section_students css
          join public.class_sections sec on sec.id = css.section_id
          where css.student_id = r.student_id and sec.class_id = r.class_id
        ))) or exists (
          select 1 from public.class_section_students css
          join public.class_sections sec on sec.id = css.section_id
          where css.student_id = r.student_id and sec.class_id = r.class_id and sec.is_active
            and (origin.section_id is null or origin.section_id = sec.id)
            and (origin.section_id is not null or origin.shift_id is null
              or sec.shift_id is null or sec.shift_id = origin.shift_id)
            and ((origin.section_id is null and origin.shift_id is null) or
              case when cardinality(css.schedule_days) > 0
                then extract(isodow from r.date)::int + 1 = any(css.schedule_days)
                else coalesce(cardinality(sec.schedule_days), 0) = 0
                  or extract(isodow from r.date)::int + 1 = any(sec.schedule_days)
              end)
        )
      )
  ) then raise exception 'Lịch đã thay đổi' using errcode = '40001'; end if;

  insert into public.attendance_records
    (id, schedule_slot_id, class_id, student_id, date, status, checkin_time, note, method, updated_by, updated_at)
    values (r.id, r.schedule_slot_id, r.class_id, r.student_id, r.date, r.status, r.checkin_time,
      r.note, r.method, r.updated_by, r.updated_at)
    on conflict (schedule_slot_id, student_id) do nothing;
  if not found then return false; end if;

  update public.student_session_bookings set status = 'Đã học', updated_at = now()
    where student_id = r.student_id and slot_id = r.schedule_slot_id and status = 'Đã đăng ký';
  select id into invoice_id from public.tuition_invoices
    where student_id = r.student_id and status <> 'Đã hủy'
      and session_count > 0 and coalesce(used_sessions, 0) < session_count
    order by due_date, id limit 1 for update;
  if found then
    update public.tuition_invoices set used_sessions = coalesce(used_sessions, 0) + 1, updated_at = now()
      where id = invoice_id;
  end if;
  return true;
end;
$$;

revoke all on function public.save_student_schedule(text,text,boolean,jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.checkin_student_session(jsonb) from public, anon, authenticated;
grant execute on function public.save_student_schedule(text,text,boolean,jsonb,jsonb) to service_role;
grant execute on function public.checkin_student_session(jsonb) to service_role;
notify pgrst, 'reload schema';
commit;

-- Rollback: ứng dụng sẽ chuyển về luồng cũ khi không còn hai RPC.
-- drop function if exists public.save_student_schedule(text,text,boolean,jsonb,jsonb);
-- drop function if exists public.checkin_student_session(jsonb);
-- drop index if exists public.idx_slots_section_date, public.idx_attendance_date_id,
--   public.idx_active_swaps_date_student, public.idx_invoice_available_sessions;
-- notify pgrst, 'reload schema';
