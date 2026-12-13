// Chấm công theo tháng (giao diện như app lịch công việc): nhân viên tự chấm trên trang riêng, chủ cửa hàng xem công và lương cả nhóm.
// Chấm theo ngày (đủ công / nửa ngày / nghỉ có phép có lương / nghỉ có phép không lương), không giờ vào / ra, không ca, không lịch.
// Quyền: nhân viên chỉ thấy và chấm của chính mình (hồ sơ nhân viên gắn với tài khoản đăng nhập), không tự đổi tick ăn trưa;
// người có quyền "Chấm công" thấy và sửa của mọi người; chỉ chủ cửa hàng (Quản lý sổ) thấy lương của người khác.
// Dùng chung bản ghi chấm công với bảng lương: chốt bảng lương thì ngày trong kỳ bị khóa với tất cả mọi người.
import { ctx, fail, one, all, nz, today, json, addDays, addMonths, inList } from '../lib/context.js';
import { requirePerm, can } from './access.js';
import { calcPay, writeTimesheet, removeTimesheet, staffSettings, teamRevenue, salesDocs, salesOnly } from './staff.js';

// Hồ sơ nhân viên của người đang đăng nhập trong sổ này (nếu có)
export const myEmployee = (b) => one(`select * from employees where book_id = ? and user_id = ? and active = 1 order by created_at limit 1`, b, ctx.uid);
const NOT_LINKED = 'Tài khoản của bạn chưa gắn với hồ sơ nhân viên — nhờ chủ cửa hàng gắn ở Nhân viên › Danh sách nhân viên (ô "Tài khoản đăng nhập")';

// Được ghi chấm công cho nhân viên này không: người có quyền chấm công, hoặc chính người đó
function writer(b, employeeId) {
  requirePerm(b, null);
  if (can(b, 'cham_cong')) return { self: false };
  const me = myEmployee(b);
  if (me && me.id === employeeId) return { self: true };
  fail(me ? 'Bạn chỉ chấm công được cho chính mình' : NOT_LINKED, 403);
}

// Phiếu lương (các bảng lương chưa hủy) của một nhân viên, mới nhất trước
const payslipsOf = (empId) => all(`select l.id, s.code, s.name, s.period_from, s.period_to, s.status, l.base, l.ot, l.bonus, l.commission, l.allowance, l.deduction, l.adjust,
    l.total, l.paid, l.unpaid, l.breakdown
  from v_paysheet_lines l join paysheets s on s.id = l.paysheet_id where l.employee_id = ? and s.status <> 'huy' order by s.period_from desc limit 12`, empId)
  .map((x) => ({ ...x, breakdown: json(x.breakdown) }));

// Người quản lý lương xem trang lương của một nhân viên đúng như nhân viên đó thấy: hóa đơn tính doanh số và phiếu lương trong tháng
export function att_employee(p) {
  const b = p.book_id;
  requirePerm(b, 'quan_ly_luong');
  const e = one(`select * from employees where book_id = ? and id = ?`, b, p.employee_id);
  if (!e) fail('Không tìm thấy nhân viên', 404);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(p.month || '') ? p.month : today().slice(0, 7);
  const from = `${month}-01`;
  const to = addDays(addMonths(from, 1), -1);
  return { month, employee_id: e.id, sales: salesDocs(b, e, from, to), payslips: payslipsOf(e.id) };
}

export function att_month(p) {
  const b = p.book_id;
  requirePerm(b, null);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(p.month || '') ? p.month : today().slice(0, 7);
  const from = `${month}-01`;
  const to = addDays(addMonths(from, 1), -1);
  const me = myEmployee(b);
  const manage = can(b, 'cham_cong'); const owner = can(b, 'quan_ly_luong');
  // Người quản lý thấy nhân viên đang làm + người đã nghỉ nhưng còn chấm công trong tháng
  const emps = manage
    ? all(`select * from employees e where book_id = ? and (active = 1 or exists (select 1 from timesheets t where t.employee_id = e.id and t.work_date between ? and ?))
      order by active desc, code`, b, from, to)
    : me ? [me] : [];
  const ids = emps.map((e) => e.id);
  const entries = ids.length ? all(`select id, employee_id, work_date, status, note, self_marked, no_lunch from timesheets
    where employee_id in ${inList(ids)} and work_date between ? and ? order by work_date`, ...ids, from, to) : [];
  const locks = ids.length ? all(`select l.employee_id, s.period_from, s.period_to, s.code from paysheet_lines l join paysheets s on s.id = l.paysheet_id
    where s.status = 'chot' and s.period_from <= ? and s.period_to >= ? and l.employee_id in ${inList(ids)}`, to, from, ...ids) : [];
  // Các lần nhập doanh thu chung trong tháng: chỉ người quản lý lương thấy chi tiết; nhân viên thấy tổng và phần được chia trong lương tạm tính
  const revenues = owner ? all(`select id, rev_date, amount, note from team_revenues where book_id = ? and rev_date between ? and ? order by rev_date desc, created_at desc`, b, from, to) : [];
  const people = emps.map((e) => {
    const c = calcPay(b, e, from, to);
    const mine = entries.filter((t) => t.employee_id === e.id);
    const showPay = owner || e.id === me?.id;
    return {
      id: e.id, code: e.code, name: e.name, title: e.title, active: !!e.active, linked: !!e.user_id, is_me: e.id === me?.id, sales_only: salesOnly(e),
      summary: { ...c.detail, rate: undefined, revenue: showPay ? c.detail.revenue : null, revenue_pct: showPay ? c.detail.revenue_pct : null,
        sales: showPay ? c.detail.sales : null, sales_pct: showPay ? c.detail.sales_pct : null, team_share: undefined, sales_share: undefined,
        self_count: mine.filter((t) => t.self_marked).length, marked_days: new Set(mine.map((t) => t.work_date)).size },
      pay: showPay ? { type: c.detail.type, rate: c.detail.rate, base: c.base, revenue_share: c.detail.team_share, sales_share: c.detail.sales_share, lunch: c.allowance, total: c.total } : null,
    };
  });
  const payslips = me ? payslipsOf(me.id) : [];
  const st = staffSettings(b);
  return {
    month, from, to, today: today(), me_id: me?.id || null, can_manage: manage, can_pay: owner,
    linked: !!me, my_sales: me ? salesDocs(b, me, from, to) : [], employees: people, entries, locks, revenues, team_revenue: owner || me ? teamRevenue(b, from, to) : null,
    payslips, settings: { lunch_rate: st.lunch_rate || 0, std_days: st.std_days },
  };
}

// Chấm một ngày (bấm ô trên lưới tháng). status 'xoa' = về "Chưa chấm".
export function att_save_day(p) {
  const b = p.book_id;
  const { self } = writer(b, p.employee_id);
  const d = p.work_date;
  const prev = one(`select * from timesheets where employee_id = ? and work_date = ? order by shift_id is not null limit 1`, p.employee_id, d);
  if (p.status === 'xoa') {
    if (prev) removeTimesheet(prev);
    return { removed: !!prev };
  }
  // Nhân viên không tự đổi tick ăn trưa (ảnh hưởng tiền lương): giữ nguyên như quản lý đã chấm
  const keepLunch = prev ? !prev.no_lunch : true;
  const lunch = self || typeof p.lunch !== 'boolean' ? keepLunch : p.lunch;
  return writeTimesheet(b, { employee_id: p.employee_id, work_date: d, status: p.status, note: p.note ?? prev?.note ?? null, lunch });
}

export function att_delete(p) {
  const t = one(`select * from timesheets where id = ?`, p.id);
  if (!t) fail('Không tìm thấy dòng chấm công');
  writer(t.book_id, t.employee_id);
  return removeTimesheet(t);
}
