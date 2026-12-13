// Chấm công theo tháng (như Bảng công của app lịch công việc): lưới T2–CN cả tháng, mỗi ngày một ô màu + chữ, bấm ô để chấm.
// Chấm theo ngày, không giờ vào / ra, không ca, không lịch: Đủ công, Nửa ngày, Nghỉ có phép có lương, Nghỉ có phép không lương (+ tick ăn trưa).
// - "Chấm công của tôi": trang riêng của nhân viên — chấm nhanh hôm nay, lưới tháng của mình, công + lương tạm tính, phiếu lương.
// - "Bảng chấm công": người có quyền chấm công xem cả nhóm (Tổng hợp + từng người); người quản lý lương thấy thêm lương tạm tính
//   và tab Doanh thu chung: nhập tay doanh thu chung của cả nhóm, đặt % chia cho từng người.
import React, { useEffect, useState } from 'react';
import { useApp, useAction, useRpcData } from '../lib/store.jsx';
import { money, qty as fq, dmy, todayVN, addDays, addMonths, match } from '../lib/format.js';
import { exportXlsx } from '../lib/excel.js';
import {
  Btn, Icon, Pill, Field, Input, NumInput, Check, Tabs, Search, ErrorBox, Note, Table, Modal, Loading, MonthInput, DateInput, ConfirmBtn, usePageTab,
} from '../components/ui.jsx';

const ST = {
  di_lam: { label: 'Đủ công', cell: 'Đủ công', cls: 'work', hint: 'Tính 1 công' },
  nua_ngay: { label: 'Nửa ngày', cell: 'Nửa ngày', cls: 'half', hint: 'Tính ½ công' },
  nghi_phep: { label: 'Có phép, có lương', cell: 'Phép có lương', cls: 'paid', hint: 'Nghỉ, vẫn tính công' },
  nghi_khong_phep: { label: 'Có phép, không lương', cell: 'Phép không lương', cls: 'off', hint: 'Nghỉ, không tính công' },
};
const WORKING = ['di_lam', 'nua_ngay'];
const WD_LONG = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const dow = (iso) => new Date(iso + 'T00:00:00Z').getUTCDay();
const dayName = (iso) => `${WD_LONG[dow(iso)]}, ${iso.slice(8)}/${iso.slice(5, 7)}`;
const pctText = (v) => `${fq(v || 0)}%`;

// ---------- dữ liệu tháng ----------
function useMonth() {
  const [month, setMonth] = useState(() => { try { return sessionStorage.getItem('att-month') || todayVN().slice(0, 7); } catch (e) { return todayVN().slice(0, 7); } });
  useEffect(() => { try { sessionStorage.setItem('att-month', month); } catch (e) { /* bỏ qua */ } }, [month]);
  const q = useRpcData('att_month', { month });
  return { month, setMonth, q, data: q.data };
}
const entriesOf = (data, empId, date) => (data?.entries || []).filter((t) => t.employee_id === empId && t.work_date === date);
const lockOf = (data, empId, date) => (data?.locks || []).find((l) => l.employee_id === empId && date >= l.period_from && date <= l.period_to);
// Ngày phải đi làm: mọi ngày trừ Chủ nhật
const expected = (date) => dow(date) !== 0;
const missingDays = (data, empId) => {
  // Nhân viên chỉ hưởng theo doanh số không cần chấm công
  if ((data.employees || []).find((e) => e.id === empId)?.sales_only) return 0;
  let n = 0;
  for (let d = data.from; d <= data.to && d <= data.today; d = addDays(d, 1)) if (expected(d) && !entriesOf(data, empId, d).length) n += 1;
  return n;
};
// Ngày mặc định khi nhập doanh thu: hôm nay nếu đang xem tháng này, không thì ngày cuối tháng đang xem
const revDefaultDate = (data) => (data.today <= data.to ? data.today : data.to);

function MonthNav({ month, setMonth }) {
  const cur = todayVN().slice(0, 7);
  return (
    <div className="row gap-s att-nav">
      <Btn small icon="back" aria-label="Tháng trước" onClick={() => setMonth(addMonths(month + '-01', -1).slice(0, 7))} />
      <div style={{ minWidth: 150 }}><MonthInput value={month} onChange={(v) => v && setMonth(v.slice(0, 7))} /></div>
      <Btn small icon="chev" aria-label="Tháng sau" onClick={() => setMonth(addMonths(month + '-01', 1).slice(0, 7))} />
      {month !== cur && <Btn small onClick={() => setMonth(cur)}>Tháng này</Btn>}
    </div>
  );
}

// ---------- lưới tháng ----------
function cellInfo(data, emp, date) {
  const rows = entriesOf(data, emp.id, date);
  if (!rows.length) {
    if (date > data.today) return { cls: 'future', text: '' };
    return expected(date) ? { cls: 'none', text: 'Chưa chấm' } : { cls: 'rest', text: 'Nghỉ' };
  }
  const main = rows.find((r) => WORKING.includes(r.status)) || rows[0];
  return { cls: ST[main.status].cls, text: ST[main.status].cell, self: rows.some((r) => r.self_marked), note: rows.some((r) => r.note) };
}

function MonthGrid({ data, emp, onPick }) {
  const first = `${data.month}-01`;
  const lead = (dow(first) + 6) % 7;
  const days = [];
  for (let d = first; d <= data.to; d = addDays(d, 1)) days.push(d);
  return (
    <div className="att-grid" role="grid" aria-label={`Bảng công ${emp.name}`}>
      {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((w) => <div key={w} className={`att-wd${w === 'CN' ? ' sun' : ''}`} role="columnheader">{w}</div>)}
      {Array.from({ length: lead }, (_, i) => <div key={'b' + i} className="att-blank" />)}
      {days.map((d) => {
        const c = cellInfo(data, emp, d); const lk = lockOf(data, emp.id, d);
        const marked = Object.values(ST).some((s) => s.cls === c.cls);
        return (
          <button key={d} type="button" role="gridcell" disabled={d > data.today}
            className={`att-cell st-${c.cls}${d === data.today ? ' today' : ''}${dow(d) === 0 ? ' sun' : ''}`}
            aria-label={`${dayName(d)}: ${c.text || 'chưa tới'}${c.self ? ', nhân viên tự chấm' : ''}${lk ? ', kỳ lương đã chốt' : ''}`}
            onClick={() => onPick(d)}>
            <span className="att-top">
              <span className="att-day">{Number(d.slice(8))}{lk && <Icon name="lock" size={11} />}</span>
              <span className="att-flags" aria-hidden="true">{c.self && <i className="f-self" title="Nhân viên tự chấm">T</i>}{c.note && <i title="Có ghi chú">…</i>}</span>
            </span>
            {marked && <span className="att-mark" aria-hidden="true" />}
            <span className="att-text">{c.text}</span>
          </button>
        );
      })}
    </div>
  );
}

function Legend() {
  return (
    <div className="att-legend small muted">
      {Object.values(ST).map((s) => <span key={s.cls} className={`st-${s.cls}`}><span className="att-mark" />{s.cell}</span>)}
      <span><i className="f-self">T</i> nhân viên tự chấm</span><span><Icon name="lock" size={11} /> kỳ lương đã chốt</span>
    </div>
  );
}

// ---------- chấm một ngày ----------
function DayEditor({ data, emp, date, onClose }) {
  const { rpc, refresh, toast } = useApp();
  const self = emp.id === data.me_id && !data.can_manage;
  const lk = lockOf(data, emp.id, date);
  const rows = entriesOf(data, emp.id, date);
  const cur = rows.find((r) => WORKING.includes(r.status)) || rows[0] || null;
  const [note, setNote] = useState(cur?.note || '');
  const [lunch, setLunch] = useState(cur ? !cur.no_lunch : true);
  useEffect(() => { setNote(cur?.note || ''); setLunch(cur ? !cur.no_lunch : true); }, [cur?.id]);
  const lunchRate = emp.summary.lunch_rate || 0;
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [undo, setUndo] = useState(null);
  const working = !cur || WORKING.includes(cur.status);
  const save = async (patch, msg) => {
    setBusy(true); setErr('');
    const before = cur;
    try {
      await rpc('att_save_day', { employee_id: emp.id, work_date: date, status: cur?.status || 'di_lam', note: note || null,
        ...(self ? {} : { lunch }), ...patch });
      refresh(); setUndo({ before, msg });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const doUndo = async () => {
    const b = undo.before; setUndo(null);
    await save(b ? { status: b.status, note: b.note, ...(self ? {} : { lunch: !b.no_lunch }) } : { status: 'xoa' });
    setUndo(null); toast('Đã hoàn tác');
  };
  const toggleLunch = (v) => { setLunch(v); if (cur && WORKING.includes(cur.status)) save({ lunch: v }, v ? 'Có hỗ trợ ăn trưa' : 'Bỏ hỗ trợ ăn trưa'); };
  return (
    <Modal title={dayName(date)} subtitle={`${emp.name}${cur ? ` · ${cur.self_marked ? 'nhân viên tự chấm' : 'quản lý chấm'}` : ' · chưa chấm'}`} onClose={onClose} size="sm">
      <div className="stack">
        {lk && <Note tone="warn">Ngày này thuộc bảng lương {lk.code} đã chốt — không sửa được.</Note>}
        <div className="field" role="group" aria-label="Chấm công"><span className="field-label">Bấm để chấm (lưu ngay)</span>
          <div className="att-choices">
            {Object.entries(ST).map(([k, s]) => (
              <button key={k} type="button" disabled={!!lk || busy} className={`att-choice st-${s.cls}${cur?.status === k ? ' on' : ''}`} aria-pressed={cur?.status === k}
                onClick={() => save({ status: k }, s.label)}>
                <span className="att-mark" /><span><b>{k.startsWith('nghi') ? 'Nghỉ ' : ''}{s.label}</b><small>{s.hint}</small></span>
                {cur?.status === k && <Icon name="check" size={16} className="att-choice-tick" />}
              </button>
            ))}
          </div>
        </div>
        {lunchRate > 0 && working && (self
          ? cur && <div className="small muted">{cur.no_lunch ? 'Ngày này không tính hỗ trợ ăn trưa' : `Ngày này có hỗ trợ ăn trưa (${money(lunchRate)} đ)`}</div>
          : <div className="att-lunch"><Check checked={lunch} disabled={!!lk || busy} onChange={toggleLunch}>Hỗ trợ ăn trưa <b>({money(lunchRate)} đ)</b></Check></div>)}
        <Field label="Ghi chú" hint={cur ? 'Lưu khi rời ô' : 'Lưu cùng lúc bấm chấm'}>
          <Input value={note} onChange={setNote} disabled={!!lk} placeholder="vd. đi khám, việc riêng…"
            onBlur={() => { if (cur && (note || '') !== (cur.note || '')) save({}, 'Ghi chú'); }} />
        </Field>
        <div className="row gap-s small">
          {undo ? <><Icon name="check" size={14} /><span>Đã lưu: {undo.msg}</span><button type="button" className="link-btn" onClick={doUndo}>Hoàn tác</button></> : <span />}
          <span className="grow" />
          {cur && !lk && <button type="button" className="link-btn" disabled={busy} onClick={() => save({ status: 'xoa' }, 'Xóa chấm công')}>Xóa chấm công ngày này</button>}
        </div>
        {err && <Note tone="bad">{err}</Note>}
      </div>
    </Modal>
  );
}

// ---------- tổng hợp công & lương ----------
function Kpis({ data, emp }) {
  const s = emp.summary;
  return (
    <div className="kpis kpis-4 att-kpis">
      <div className="kpi key"><span className="kpi-label">Công tính lương</span><span className="kpi-value">{fq(s.paid_days)}</span>
        <span className="kpi-sub">{fq(s.days)} ngày đi làm{s.half_days ? ` (${s.half_days} nửa ngày)` : ''} · chuẩn {s.std_days}</span></div>
      <div className="kpi"><span className="kpi-label">Nghỉ có lương</span><span className="kpi-value">{s.leave_days}</span><span className="kpi-sub">vẫn tính công</span></div>
      <div className="kpi"><span className="kpi-label">Nghỉ không lương</span><span className="kpi-value">{s.absent_days}</span><span className="kpi-sub">không tính công</span></div>
      {s.revenue != null
        ? <div className="kpi"><span className="kpi-label">Doanh thu chung</span><span className="kpi-value">{money(s.revenue)}</span><span className="kpi-sub">được chia {pctText(s.revenue_pct)}</span></div>
        : <div className="kpi"><span className="kpi-label">Ngày chưa chấm</span><span className="kpi-value">{missingDays(data, emp.id)}</span><span className="kpi-sub">đến hôm nay</span></div>}
    </div>
  );
}

function PayCard({ emp, title = 'Lương tạm tính tháng này' }) {
  const p = emp.pay; const s = emp.summary;
  if (!p) return null;
  const leave = s.leave_days ? ` (gồm ${s.leave_days} ngày nghỉ có lương)` : '';
  const lines = [
    ['Lương theo công', p.base, `${money(p.rate)} ÷ ${s.std_days} công × ${fq(s.paid_days)} công${leave}`, true],
    ['Chia % doanh thu chung', p.revenue_share, `${pctText(s.revenue_pct)} × ${money(s.revenue)} đ doanh thu chung đến hôm nay`, s.revenue_pct > 0],
    ['Hoa hồng doanh số bán', p.sales_share, `${pctText(s.sales_pct)} × ${money(s.sales)} đ doanh số các hóa đơn mình bán đến hôm nay`, s.sales_pct > 0],
    ['Hỗ trợ ăn trưa', p.lunch, `${s.lunch_days} ngày × ${money(s.lunch_rate)} đ`, s.lunch_rate > 0],
  ].filter((l) => l[3]);
  return (
    <section className="card stack-s att-pay">
      <div className="att-pay-head"><span className="small muted">{title}</span><span className="att-total">{money(p.total)} đ</span></div>
      {lines.map(([l, v, sub]) => (
        <div key={l} className="row att-payline"><span className="grow">{l}<div className="small muted">{sub}</div></span><b>{money(v)}</b></div>
      ))}
      <div className="small muted">Tạm tính theo chấm công và doanh thu đến hôm nay; số chính thức theo bảng lương được chốt.</div>
    </section>
  );
}

// Link trang chấm công để nhân viên lưu lại / chủ gửi cho nhân viên (đăng nhập xong mở thẳng trang này)
export const attLink = () => `${location.origin}${location.pathname}#cham-cong-cua-toi`;
export function CopyAttLink({ label = 'Link chấm công' }) {
  const { toast } = useApp();
  const link = attLink();
  const box = React.useRef(null);
  // Cách cũ (chọn chữ trong ô + lệnh copy) khi trình duyệt chặn API bộ nhớ tạm (trang http, khung nhúng, chưa cấp quyền)
  const legacyCopy = () => { const el = box.current; if (!el) return false; el.focus(); el.select(); try { return document.execCommand('copy'); } catch (e) { return false; } };
  const copy = async () => {
    let ok = false;
    try { await navigator.clipboard.writeText(link); ok = true; } catch (e) { ok = legacyCopy(); }
    toast(ok ? 'Đã chép link chấm công' : 'Trình duyệt chặn chép tự động — bấm vào ô link rồi Ctrl+C', ok ? undefined : 'err');
  };
  return (
    <div className="att-link">
      <span className="small muted">{label}</span>
      <input ref={box} readOnly value={link} aria-label={label} onFocus={(e) => e.target.select()} />
      <Btn small icon="copy" onClick={copy}>Sao chép</Btn>
    </div>
  );
}

// ---------- TRANG CỦA NHÂN VIÊN ----------
// Chấm nhanh hôm nay: một chạm Đủ công / Nửa ngày; nghỉ hoặc ghi chú thì mở popup của ngày
function TodayCard({ data, emp, onPick }) {
  const { run, busy } = useAction();
  const rows = entriesOf(data, emp.id, data.today);
  const main = rows.find((r) => WORKING.includes(r.status)) || rows[0];
  const locked = lockOf(data, emp.id, data.today);
  const mark = (status) => run('att_save_day', { employee_id: emp.id, work_date: data.today, status }, `Đã chấm hôm nay: ${ST[status].label}`);
  return (
    <section className="card att-today">
      <div className="grow stack-s">
        <div className="small muted">Hôm nay · {dayName(data.today)}</div>
        {main
          ? <div className={`att-today-st st-${ST[main.status].cls}`}><span className="att-mark" />{main.status.startsWith('nghi') ? 'Nghỉ ' : ''}{ST[main.status].label}</div>
          : <div className="att-today-st muted">Bạn chưa chấm công hôm nay</div>}
      </div>
      {!locked && (
        <div className="row gap-s att-today-btns">
          <Btn kind={main?.status === 'di_lam' ? 'primary' : 'ghost'} className="att-big" busy={busy} icon="check" onClick={() => mark('di_lam')}>Đủ công</Btn>
          <Btn kind={main?.status === 'nua_ngay' ? 'primary' : 'ghost'} className="att-big" busy={busy} onClick={() => mark('nua_ngay')}>Nửa ngày</Btn>
          <Btn className="att-big" onClick={() => onPick(data.today)}>Nghỉ / khác…</Btn>
        </div>
      )}
    </section>
  );
}

export function MyAttendancePage() {
  const { month, setMonth, q, data } = useMonth();
  const [pick, setPick] = useState(null);
  const emp = data?.employees.find((e) => e.id === data.me_id);
  if (emp?.sales_only) return <MySalesPage month={month} setMonth={setMonth} data={data} emp={emp} />;
  return (
    <div className="stack">
      <div className="page-head"><div className="grow"><h1 className="page-title">Chấm công của tôi</h1></div><MonthNav month={month} setMonth={setMonth} /></div>
      <ErrorBox error={q.error} />
      {!data ? <Loading /> : !data.linked ? (
        <Note tone="warn">Tài khoản của bạn chưa gắn với hồ sơ nhân viên nào nên chưa chấm công được. Nhờ chủ cửa hàng mở Nhân viên › Danh sách nhân viên, chọn tên bạn và gắn ô “Tài khoản đăng nhập”.</Note>
      ) : (
        <>
          {month === data.today.slice(0, 7) && <TodayCard data={data} emp={emp} onPick={setPick} />}
          <div className="att-layout">
            <section className="card stack-s">
              <div className="row"><b className="grow">Bảng công tháng {Number(month.slice(5))}/{month.slice(0, 4)}</b><span className="small muted">Bấm vào ngày để chấm hoặc sửa</span></div>
              <MonthGrid data={data} emp={emp} onPick={setPick} />
              <Legend />
            </section>
            <div className="stack">
              <PayCard emp={emp} title={month === data.today.slice(0, 7) ? 'Lương tạm tính tháng này' : `Lương tạm tính tháng ${Number(month.slice(5))}`} />
              <Kpis data={data} emp={emp} />
            </div>
          </div>
          <Payslips rows={data.payslips} />
          <CopyAttLink label="Link chấm công của bạn (lưu lại để mở nhanh)" />
        </>
      )}
      {pick && emp && <DayEditor data={data} emp={emp} date={pick} onClose={() => setPick(null)} />}
    </div>
  );
}

// ---------- DOANH SỐ CỦA TÔI (nhân viên không lương ngày, chỉ hưởng % doanh số) ----------
function MySalesPage({ month, setMonth, data, emp }) {
  return (
    <div className="stack">
      <div className="page-head"><div className="grow"><h1 className="page-title">Doanh số của tôi</h1></div><MonthNav month={month} setMonth={setMonth} /></div>
      <SalesView month={month} emp={emp} rows={data.my_sales || []} payslips={data.payslips} />
    </div>
  );
}

// Phần thân trang "Doanh số của tôi" — dùng chung cho nhân viên tự xem và người quản lý lương xem hộ
function SalesView({ month, emp, rows, payslips }) {
  const s = emp.summary; const p = emp.pay || {};
  const m = `tháng ${Number(month.slice(5))}/${month.slice(0, 4)}`;
  return (
    <>
      <div className="kpis kpis-4">
        <div className="kpi key"><span className="kpi-label">Doanh số bán {m}</span><span className="kpi-value">{money(s.sales || 0)} đ</span><span className="kpi-sub">{rows.filter((r) => r.revenue > 0).length} hóa đơn · đã trừ hàng trả</span></div>
        <div className="kpi"><span className="kpi-label">% được hưởng</span><span className="kpi-value">{pctText(s.sales_pct || 0)}</span><span className="kpi-sub">trên doanh số bán</span></div>
        <div className="kpi"><span className="kpi-label">Tiền hưởng tạm tính</span><span className="kpi-value">{money(p.sales_share || 0)} đ</span><span className="kpi-sub">{pctText(s.sales_pct || 0)} × {money(s.sales || 0)} đ</span></div>
        {s.revenue_pct > 0 && <div className="kpi"><span className="kpi-label">Chia doanh thu chung</span><span className="kpi-value">{money(p.revenue_share || 0)} đ</span><span className="kpi-sub">{pctText(s.revenue_pct)} × {money(s.revenue)} đ</span></div>}
      </div>
      <section className="card stack-s">
        <b>Hóa đơn tính vào doanh số {m}</b>
        <Table dense rows={rows} empty={`Chưa có hóa đơn nào ghi ${emp.is_me ? 'bạn' : emp.name} là người bán trong tháng này`} foot={{ v: money(s.sales || 0) }} columns={[
          { key: 'd', label: 'Ngày', render: (r) => dmy(r.date) },
          { key: 'c', label: 'Hóa đơn', render: (r) => <><b>{r.code}</b>{r.revenue < 0 ? <div className="cell-sub">trả hàng · đơn {r.order_code}</div> : <div className="cell-sub">đơn {r.order_code}</div>}</> },
          { key: 'k', label: 'Khách hàng', render: (r) => r.customer_name || '—' },
          { key: 'v', label: 'Doanh số', align: 'right', render: (r) => <span className={r.revenue < 0 ? 'bad' : ''}>{money(r.revenue)}</span> },
        ]} />
        <div className="small muted">Doanh số = tiền hàng các hóa đơn đã giao có Người bán là {emp.is_me ? 'bạn' : emp.name} (chưa gồm VAT, cước), trừ hàng khách trả. Số chính thức theo bảng lương được chốt.</div>
      </section>
      <Payslips rows={payslips} salesOnly />
    </>
  );
}

const slipStatus = (l) => (l.status === 'tam' ? <Pill tone="warn">Tạm tính</Pill> : l.unpaid > 0 ? <Pill tone="info">Chờ trả {money(l.unpaid)}</Pill> : <Pill tone="good">Đã trả</Pill>);
function Payslips({ rows, salesOnly }) {
  return (
    <section className="card stack-s">
      <b>Phiếu lương</b>
      <Table dense rows={rows} empty="Chưa có bảng lương nào" columns={[
        { key: 'c', label: 'Bảng lương', render: (l) => <><div className="cell-main">{l.name}</div><div className="cell-sub">{l.code} · {dmy(l.period_from)} – {dmy(l.period_to)}</div></> },
        ...(salesOnly ? [{ key: 'r', label: 'Hưởng theo doanh số', align: 'right', render: (l) => money(l.commission + l.bonus) }] : [
          { key: 'b', label: 'Lương chính', align: 'right', render: (l) => money(l.base) },
          { key: 'r', label: '% doanh thu', align: 'right', render: (l) => money(l.commission + l.bonus) },
          { key: 'a', label: 'Ăn trưa', align: 'right', render: (l) => money(l.allowance) }]),
        { key: 'j', label: 'Cộng / trừ', align: 'right', render: (l) => money(l.adjust + l.ot - l.deduction) },
        { key: 't', label: 'Thực nhận', align: 'right', render: (l) => <b>{money(l.total)}</b> },
        { key: 's', label: 'Trạng thái', render: slipStatus },
      ]} />
    </section>
  );
}

// ---------- LƯƠNG TẠM TÍNH CẢ NHÓM (trang Bảng lương của người quản lý lương) ----------
// Mỗi nhân viên một dòng với lương tạm tính đến hôm nay (cùng cách tính với trang nhân viên tự xem);
// bấm một dòng để xem đúng trang lương mà nhân viên đó nhìn thấy.
export function PayPreview() {
  const { month, setMonth, q, data } = useMonth();
  const emps = (data?.employees || []).filter((e) => e.pay && (e.active || e.pay.total));
  const sum = (k) => emps.reduce((s, e) => s + (e.pay[k] || 0), 0);
  return (
    <div className="stack">
      <div className="row gap"><span className="grow small muted">Lương tạm tính tháng {Number(month.slice(5))}/{month.slice(0, 4)} theo chấm công và doanh thu đến hôm nay — giống số nhân viên thấy trên trang của mình. Bấm một người để xem chi tiết.</span>
        <MonthNav month={month} setMonth={setMonth} /></div>
      <ErrorBox error={q.error} />
      {data && !data.can_pay ? <Note tone="warn">Bạn chưa có quyền xem lương của nhân viên.</Note> : (
        <Table rows={data ? emps : null} empty="Chưa có nhân viên — thêm ở Nhân viên › Danh sách nhân viên"
          foot={data ? { b: money(sum('base')), r: money(sum('revenue_share')), h: money(sum('sales_share')), a: money(sum('lunch')), t: money(sum('total')) } : null}
          expand={(e) => <EmployeePay data={data} emp={e} month={month} />} columns={[
            { key: 'n', label: 'Nhân viên', render: (e) => <><div className="cell-main">{e.name}{!e.active && <> <Pill tone="mute">đã nghỉ</Pill></>}</div>
              <div className="cell-sub">{e.code}{e.title ? ` · ${e.title}` : ''}{e.sales_only ? ' · hưởng theo doanh số' : ` · ${fq(e.summary.paid_days)} công`}</div></> },
            { key: 'b', label: 'Lương theo công', align: 'right', render: (e) => (e.sales_only ? '—' : money(e.pay.base)) },
            { key: 'r', label: '% doanh thu chung', align: 'right', render: (e) => (e.summary.revenue_pct ? <>{money(e.pay.revenue_share)}<div className="cell-sub">{pctText(e.summary.revenue_pct)} × {money(e.summary.revenue)}</div></> : '—') },
            { key: 'h', label: 'Hoa hồng doanh số', align: 'right', render: (e) => (e.summary.sales_pct ? <>{money(e.pay.sales_share)}<div className="cell-sub">{pctText(e.summary.sales_pct)} × {money(e.summary.sales)}</div></> : '—') },
            { key: 'a', label: 'Ăn trưa', align: 'right', render: (e) => (e.pay.lunch ? money(e.pay.lunch) : '—') },
            { key: 't', label: 'Lương tạm tính', align: 'right', render: (e) => <b>{money(e.pay.total)}</b> },
          ]} />
      )}
    </div>
  );
}

// Trang lương của một nhân viên, đúng như nhân viên đó tự xem (Doanh số của tôi / Chấm công của tôi)
function EmployeePay({ data, emp, month }) {
  const q = useRpcData('att_employee', { month, employee_id: emp.id });
  const [pick, setPick] = useState(null);
  const x = q.data?.employee_id === emp.id && q.data?.month === month ? q.data : null;
  if (q.error) return <ErrorBox error={q.error} />;
  if (!x) return <Loading />;
  if (emp.sales_only) return <div className="stack"><SalesView month={month} emp={emp} rows={x.sales} payslips={x.payslips} /></div>;
  return (
    <div className="stack">
      <div className="att-layout">
        <section className="card stack-s">
          <div className="row"><b className="grow">Bảng công tháng {Number(month.slice(5))}/{month.slice(0, 4)}</b><span className="small muted">Bấm vào ngày để chấm hoặc sửa</span></div>
          <MonthGrid data={data} emp={emp} onPick={setPick} />
          <Legend />
        </section>
        <div className="stack">
          <PayCard emp={emp} title={month === data.today.slice(0, 7) ? 'Lương tạm tính tháng này' : `Lương tạm tính tháng ${Number(month.slice(5))}`} />
          <Kpis data={data} emp={emp} />
        </div>
      </div>
      <Payslips rows={x.payslips} />
      {pick && <DayEditor data={data} emp={emp} date={pick} onClose={() => setPick(null)} />}
    </div>
  );
}

// ---------- DOANH THU CHUNG CỦA NHÓM (người quản lý lương) ----------
const sharePct = (data) => data.employees.filter((e) => e.active).reduce((s, e) => s + (e.summary.revenue_pct || 0), 0);

function RevenueForm({ data, row, onClose }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ rev_date: row.rev_date || revDefaultDate(data), amount: row.amount ?? null, note: row.note || '' });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const pct = sharePct(data);
  return (
    <Modal title={row.id ? 'Sửa doanh thu chung' : 'Nhập doanh thu chung'} onClose={onClose} size="sm"
      footer={<>
        {row.id && <ConfirmBtn kind="danger" icon="trash" busy={busy} onConfirm={async () => { if (await run('delete_team_revenue', { id: row.id }, 'Đã xóa doanh thu')) onClose(); }}>Xóa</ConfirmBtn>}
        <span className="grow" /><Btn onClick={onClose}>Thôi</Btn>
        <Btn kind="primary" busy={busy} onClick={async () => { if (await run('save_team_revenue', { id: row.id || null, ...f }, 'Đã lưu doanh thu chung')) onClose(); }}>Lưu</Btn>
      </>}>
      <div className="stack">
        <div className="grid">
          <Field label="Ngày" required><DateInput value={f.rev_date} onChange={(v) => set('rev_date', v)} /></Field>
          <Field label="Doanh thu chung của nhóm" required><NumInput value={f.amount} onChange={(v) => set('amount', v)} autoFocus /></Field>
        </div>
        <Field label="Ghi chú"><Input value={f.note} onChange={(v) => set('note', v)} placeholder="vd. doanh thu tuần 1, đơn công trình…" /></Field>
        {pct > 0 && f.amount ? <div className="small muted">Đang chia tổng {pctText(pct)} cho nhân viên → khoản này chia ra {money(f.amount * pct / 100)} đ.</div> : null}
      </div>
    </Modal>
  );
}

// Ô đặt % doanh thu ngay trên bảng: sửa xong bấm Lưu
function PctCell({ emp }) {
  const { run, busy } = useAction();
  const [v, setV] = useState(emp.summary.revenue_pct || 0);
  useEffect(() => setV(emp.summary.revenue_pct || 0), [emp.summary.revenue_pct]);
  const dirty = Number(v || 0) !== Number(emp.summary.revenue_pct || 0);
  return (
    <div className="row gap-s att-pct" onClick={(e) => e.stopPropagation()}>
      <NumInput money={false} suffix="%" min={0} max={100} value={v} onChange={setV} style={{ width: 96 }} aria-label={`% doanh thu của ${emp.name}`} />
      {dirty && <Btn small kind="primary" busy={busy} onClick={() => run('set_revenue_pct', { employee_id: emp.id, pct: Number(v) || 0 }, `Đã đặt ${pctText(v)} doanh thu cho ${emp.name}`)}>Lưu</Btn>}
    </div>
  );
}

function RevenueBoard({ data, onEdit }) {
  const emps = data.employees.filter((e) => e.active);
  const pct = sharePct(data);
  const share = emps.reduce((s, e) => s + (e.pay?.revenue_share || 0), 0);
  return (
    <div className="stack">
      <div className="kpis kpis-3">
        <div className="kpi key"><span className="kpi-label">Doanh thu chung tháng {Number(data.month.slice(5))}</span><span className="kpi-value">{money(data.team_revenue)}</span><span className="kpi-sub">{data.revenues.length} lần nhập</span></div>
        <div className="kpi"><span className="kpi-label">Tổng % chia cho nhân viên</span><span className={`kpi-value${pct > 100 ? ' bad' : ''}`}>{pctText(pct)}</span><span className="kpi-sub">{pct > 100 ? 'vượt quá 100%' : 'cộng % của từng người'}</span></div>
        <div className="kpi"><span className="kpi-label">Tiền chia cho nhân viên</span><span className="kpi-value">{money(share)}</span><span className="kpi-sub">đã cộng vào lương tạm tính</span></div>
      </div>
      <div className="att-layout">
        <section className="card stack-s">
          <div className="row"><b className="grow">Các lần nhập doanh thu chung</b><Btn small kind="primary" icon="plus" onClick={() => onEdit({})}>Nhập doanh thu</Btn></div>
          <Table rows={data.revenues} empty="Chưa nhập doanh thu chung trong tháng" onRow={(r) => onEdit(r)} columns={[
            { key: 'd', label: 'Ngày', render: (r) => dmy(r.rev_date) },
            { key: 'n', label: 'Ghi chú', render: (r) => r.note || <span className="muted">—</span> },
            { key: 'a', label: 'Doanh thu', align: 'right', render: (r) => <b>{money(r.amount)}</b> },
          ]} />
          <div className="small muted">Người quản lý nhập tay doanh thu chung của cả nhóm. Bấm một dòng để sửa hoặc xóa; doanh thu trong kỳ lương đã chốt thì bị khóa.</div>
        </section>
        <section className="card stack-s">
          <b>Chia cho từng người</b>
          <Table rows={emps} empty="Chưa có nhân viên" columns={[
            { key: 'n', label: 'Nhân viên', render: (e) => <><div className="cell-main">{e.name}</div><div className="cell-sub">{e.code}{e.title ? ` · ${e.title}` : ''}</div></> },
            { key: 'p', label: '% được chia', render: (e) => <PctCell emp={e} /> },
            { key: 's', label: 'Được chia', align: 'right', render: (e) => <b>{money(e.pay?.revenue_share)}</b> },
          ]} />
        </section>
      </div>
    </div>
  );
}

// ---------- TRANG CỦA CHỦ / NHÂN SỰ ----------
export function AttendanceBoardPage(props) {
  const { open } = useApp();
  const { month, setMonth, q, data } = useMonth();
  const [tab, setTab] = usePageTab(props, 'tong-hop');
  const [search, setSearch] = useState('');
  const [pick, setPick] = useState(null);
  const [setup, setSetup] = useState(false);
  const [rev, setRev] = useState(null);
  const emps = data?.employees || [];
  const emp = emps.find((e) => e.id === tab);
  const rows = emps.filter((e) => match(`${e.code} ${e.name} ${e.title || ''}`, search));
  const pay = !!data?.can_pay;
  const view = emp ? 'nguoi' : pay && tab === 'doanh-thu' ? 'doanh-thu' : 'tong-hop';
  const xlsx = () => exportXlsx(`bang-cong-${month}.xlsx`, [{ name: `Công ${month}`, rows: emps.map((e) => ({ code: e.code, name: e.name, ...e.summary, missing: missingDays(data, e.id), share: e.pay?.revenue_share, total: e.pay?.total })), columns: [
    { key: 'code', label: 'Mã' }, { key: 'name', label: 'Nhân viên' }, { key: 'days', label: 'Ngày đi làm' }, { key: 'half_days', label: 'Trong đó nửa ngày' },
    { key: 'leave_days', label: 'Nghỉ có phép có lương' }, { key: 'absent_days', label: 'Nghỉ có phép không lương' }, { key: 'paid_days', label: 'Công tính lương' }, { key: 'missing', label: 'Ngày chưa chấm' },
    ...(pay ? [{ key: 'revenue_pct', label: '% doanh thu chung' }, { key: 'share', label: 'Được chia' }, { key: 'lunch_amount', label: 'Ăn trưa' }, { key: 'total', label: 'Lương tạm tính' }] : [])] }]);
  return (
    <div className="stack">
      <div className="page-head"><div className="grow"><h1 className="page-title">Bảng chấm công</h1></div>
        <MonthNav month={month} setMonth={setMonth} />
        <Btn icon="dl" disabled={!data} onClick={xlsx}>Xuất Excel</Btn>
        {pay && <Btn icon="gear" onClick={() => setSetup(true)}>Thiết lập</Btn>}
        {pay && <Btn kind="primary" icon="cash" onClick={() => open('paysheet-new', {})}>Lập bảng lương</Btn>}
      </div>
      <ErrorBox error={q.error} />
      {!data ? <Loading /> : (
        <>
          <Tabs value={view === 'nguoi' ? tab : view} onChange={setTab} tabs={[{ value: 'tong-hop', label: 'Tổng hợp' }, ...(pay ? [{ value: 'doanh-thu', label: 'Doanh thu chung', gap: true }] : []),
            ...emps.map((e, i) => ({ value: e.id, label: e.name, gap: i === 0 }))]} />
          {view === 'doanh-thu' ? <RevenueBoard data={data} onEdit={setRev} /> : view === 'tong-hop' ? (
            <>
              <div className="kpis kpis-4">
                <div className="kpi"><span className="kpi-label">Nhân viên</span><span className="kpi-value">{emps.filter((e) => e.active).length}</span><span className="kpi-sub">đang làm việc</span></div>
                <div className="kpi"><span className="kpi-label">Ngày chưa chấm</span><span className="kpi-value">{emps.reduce((s, e) => s + missingDays(data, e.id), 0)}</span><span className="kpi-sub">cả nhóm, đến hôm nay</span></div>
                {pay && <div className="kpi"><span className="kpi-label">Doanh thu chung</span><span className="kpi-value">{money(data.team_revenue)}</span><span className="kpi-sub">tháng {Number(month.slice(5))}</span></div>}
                {pay && <div className="kpi key"><span className="kpi-label">Lương tạm tính</span><span className="kpi-value">{money(emps.reduce((s, e) => s + (e.pay?.total || 0), 0))}</span><span className="kpi-sub">cả nhóm, đến hôm nay</span></div>}
              </div>
              <section className="card stack-s">
                <div className="row gap"><Search value={search} onChange={setSearch} placeholder="Tìm nhân viên" /></div>
                <Table rows={rows} empty="Chưa có nhân viên — thêm ở Nhân viên › Danh sách nhân viên" onRow={(e) => setTab(e.id)} columns={[
                  { key: 'n', label: 'Nhân viên', render: (e) => <><div className="cell-main">{e.name}{!e.active && <> <Pill tone="mute">đã nghỉ</Pill></>}</div>
                    <div className="cell-sub">{e.code}{e.title ? ` · ${e.title}` : ''}{!e.linked ? ' · chưa gắn tài khoản' : ''}</div></> },
                  { key: 'c', label: 'Công tính lương', align: 'right', render: (e) => <><b>{fq(e.summary.paid_days)}</b>{e.summary.half_days ? <div className="cell-sub">{e.summary.half_days} nửa ngày</div> : null}</> },
                  { key: 'p', label: 'Nghỉ có lương', align: 'right', render: (e) => e.summary.leave_days || '—' },
                  { key: 'k', label: 'Nghỉ không lương', align: 'right', render: (e) => e.summary.absent_days || '—' },
                  { key: 'm', label: 'Chưa chấm', align: 'right', render: (e) => { if (e.sales_only) return <span className="muted small">theo doanh số</span>; const n = missingDays(data, e.id); return n ? <span className="bad">{n} ngày</span> : <span className="good">Đủ</span>; } },
                  ...(pay ? [{ key: 'r', label: 'Chia doanh thu', align: 'right', render: (e) => (e.summary.revenue_pct ? <>{money(e.pay.revenue_share)}<div className="cell-sub">{pctText(e.summary.revenue_pct)}</div></> : '—') },
                    { key: 't', label: 'Lương tạm tính', align: 'right', render: (e) => <b>{money(e.pay.total)}</b> }] : []),
                ]} />
                <div className="small muted">Bấm vào một người để xem lưới công từng ngày và chấm. “Chưa chấm” = ngày T2–T7 đến hôm nay mà chưa chấm.</div>
                <CopyAttLink label="Link chấm công gửi cho nhân viên" />
              </section>
            </>
          ) : (
            <div className="att-layout">
              <section className="card stack-s">
                <div className="row gap-s"><b className="grow">{emp.name} · tháng {Number(month.slice(5))}/{month.slice(0, 4)}</b>
                  {!emp.linked && <Pill tone="warn">Chưa gắn tài khoản — chưa tự chấm được</Pill>}</div>
                <MonthGrid data={data} emp={emp} onPick={setPick} />
                <Legend />
              </section>
              <div className="stack">
                {pay && <PayCard emp={emp} title="Lương tạm tính" />}
                <Kpis data={data} emp={emp} />
              </div>
            </div>
          )}
        </>
      )}
      {pick && emp && <DayEditor data={data} emp={emp} date={pick} onClose={() => setPick(null)} />}
      {setup && data && <SetupForm data={data} onClose={() => setSetup(false)} />}
      {rev && data && <RevenueForm data={data} row={rev} onClose={() => setRev(null)} />}
    </div>
  );
}

// Thiết lập nhanh ngay trên Bảng chấm công: mức hỗ trợ ăn trưa và cách tính công (cùng dữ liệu với Nhân viên › Thiết lập nhân viên)
function SetupForm({ data, onClose }) {
  const { loadBooks } = useApp();
  const { run, busy } = useAction();
  const [f, setF] = useState({ ...data.settings });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  return (
    <Modal title="Thiết lập chấm công & lương" onClose={onClose} size="sm"
      footer={<><Btn onClick={onClose}>Thôi</Btn><Btn kind="primary" busy={busy} onClick={async () => {
        if (await run('save_staff_settings', { settings: { std_days: Number(f.std_days) || 26, lunch_rate: Number(f.lunch_rate) || 0 } }, 'Đã lưu thiết lập')) { loadBooks(); onClose(); }
      }}>Lưu</Btn></>}>
      <div className="stack">
        <Field label="Hỗ trợ ăn trưa (đ / ngày đi làm)" hint="Tính cho mỗi ngày đủ công hoặc nửa ngày có tick ăn trưa. 0 = không hỗ trợ. Mức riêng từng người đặt ở hồ sơ nhân viên › Thiết lập lương">
          <NumInput min={0} value={f.lunch_rate} onChange={(v) => set('lunch_rate', v)} /></Field>
        <Field label="Ngày công chuẩn / tháng" hint="Lương tháng ÷ số này = tiền mỗi công. Từng người đặt riêng được ở Thiết lập lương">
          <NumInput money={false} min={1} max={31} value={f.std_days} onChange={(v) => set('std_days', v)} /></Field>
        <div className="small muted">Ngày nghỉ có phép có lương luôn tính công; nghỉ có phép không lương không tính.</div>
      </div>
    </Modal>
  );
}
