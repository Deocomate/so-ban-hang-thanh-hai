// Ngay dưới bảng nhập hàng theo tháng (Sổ công nợ / Thanh Hải Xưởng): bảng TRẢ HÀNG (trả hàng nhập cho nhà cung cấp, trừ công nợ)
// và bảng CHI PHÍ KHÁC (các khoản mình phải trả thêm, ghi nợ nhà cung cấp như phiếu mua dịch vụ) kèm nút ghi nhanh.
import React, { useEffect, useState } from 'react';
import { useApp, useAction } from '../lib/store.jsx';
import { useFunds } from '../lib/lookups.js';
import { money, qty as fq, dmy, todayVN } from '../lib/format.js';
import { Btn, Table, Modal, Field, Input, NumInput, DateInput, Check, Select, ErrorBox } from '../components/ui.jsx';
import { LoanForm } from './PurchaseMonth.jsx';

const sum = (list, k = 'amount') => list.reduce((t, x) => t + (x[k] || 0), 0);
const pad = (m) => String(m).padStart(2, '0');

// Ghi nhanh một khoản chi phí khác phải trả nhà cung cấp: tính vào chi phí, phần chưa trả cộng vào công nợ
function OtherCostForm({ sid, supName, month, year, onClose }) {
  const { can } = useApp();
  const funds = useFunds(can('thu_chi'));
  const { run, busy } = useAction();
  const t = todayVN();
  // Đang xem tháng khác tháng hiện tại: ngày mặc định là cuối tháng đang xem
  const def = month && `${year}-${pad(month)}` !== t.slice(0, 7) && `${year}-${pad(month)}` < t.slice(0, 7)
    ? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) : t;
  const [f, setF] = useState({ date: def, description: '', amount: null, payNow: false, fund_id: '' });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  useEffect(() => { if (!f.fund_id && funds.data?.length) set('fund_id', funds.data[0].id); }, [funds.data]);
  const save = async () => {
    const r = await run('save_expense', { service: true, supplier_id: sid, date: f.date, expense_group: 'Quản lý & khác', category: 'Chi phí khác',
      description: f.description.trim() || null, amount: f.amount, pay_now: f.payNow && can('thu_chi') ? { fund_id: f.fund_id, method: 'Tiền mặt' } : null },
    (x) => `Đã ghi chi phí khác ${x.code}${x.payment_code ? ' · phiếu chi ' + x.payment_code : ''}`);
    if (r) onClose();
  };
  return (
    <Modal title="Ghi chi phí khác" subtitle={`Khoản mình phải trả thêm cho ${supName}: tính vào chi phí, phần chưa trả cộng vào công nợ.`} onClose={onClose}
      footer={<><Btn onClick={onClose}>Thôi</Btn><Btn kind="primary" busy={busy} onClick={save}>Lưu</Btn></>}>
      <div className="grid">
        <Field label="Nội dung" wide><Input value={f.description} onChange={(v) => set('description', v)} autoFocus placeholder="vd. Bốc xếp, pallet, phí gia công…" /></Field>
        <Field label="Số tiền" required><NumInput value={f.amount} onChange={(v) => set('amount', v)} /></Field>
        <Field label="Ngày"><DateInput value={f.date} onChange={(v) => set('date', v)} max={t} /></Field>
      </div>
      {can('thu_chi') && <div className="row gap"><Check checked={f.payNow} onChange={(v) => set('payNow', v)}>Đã trả ngay</Check>
        {f.payNow && <Select value={f.fund_id} onChange={(v) => set('fund_id', v)} options={(funds.data || []).map((x) => ({ value: x.id, label: x.name }))} style={{ maxWidth: 260 }} />}</div>}
      {!f.payNow && <div className="muted small">Chưa trả: khoản này cộng vào số còn nợ {supName}; khi trả tiền thì lập phiếu chi trả nhà cung cấp như bình thường.</div>}
    </Modal>
  );
}

// q: kết quả rpt_supplier_extras (trang cha tải để cộng trừ vào số còn nợ ở bảng Thanh toán)
export function SupplierExtras({ q, sid, supName, year, month }) {
  const { open, can } = useApp();
  const [adding, setAdding] = useState(false);
  const [loan, setLoan] = useState(null); // khoản vay (mã VAY…) đang sửa
  const { data: d, error } = q;
  if (!sid) return null;
  const inPeriod = (x) => !month || Number(x.day.slice(5, 7)) === month;
  const tag = month ? `T${pad(month)}.${year}` : `NĂM ${year}`;
  // Như bảng nhập hàng: ngày và mã phiếu chỉ ghi ở dòng đầu của mỗi phiếu trả
  let last = null;
  const rets = (d?.returns || []).filter(inPeriod).map((r) => { const k = r.return_id || r.id; const first = k !== last; last = k; return { ...r, first }; });
  const costs = d?.costs ? d.costs.filter(inPeriod) : null;
  const retTotal = sum(rets);
  return <>
    <ErrorBox error={error} />
    {loan && <LoanForm loan={{ ...loan, id: loan.id.slice(3), supplier_name: supName }} onClose={() => setLoan(null)} />}
    {adding && <OtherCostForm sid={sid} supName={supName} month={month} year={year} onClose={() => setAdding(false)} />}
    <section className="dbb-panel sbuy-extra">
      <div className="dbb-bar"><span>TRẢ HÀNG {tag}</span>
        <span className="row gap-s" style={{ alignItems: 'center' }}>
          {can('nhap_hang') && <Btn small icon="return" onClick={() => open('po-return', { supplier_id: sid })}>Trả hàng</Btn>}
          <b>{retTotal ? `−${money(retTotal)}` : money(0)}</b></span></div>
      <Table dense rowKey="id" rows={d ? rets : null} onRow={(r) => r.return_id && open('sret', { id: r.return_id })} rowClass={(r) => (r.first ? 'sbuy-first' : '')}
        empty={month ? `Không trả hàng trong tháng ${month}/${year}` : `Không trả hàng trong năm ${year}`}
        columns={[
          { key: 'd', label: 'Ngày', className: 'nowrap', render: (r) => (r.first ? dmy(r.day) : '') },
          { key: 'c', label: 'Phiếu trả', className: 'nowrap', render: (r) => (r.first ? <>{r.code}{r.reason && <div className="cell-sub">{r.reason}</div>}</> : '') },
          { key: 'p', label: 'Tên hàng', render: (r) => r.product_name },
          { key: 'u', label: 'ĐVT', render: (r) => r.unit },
          { key: 'q', label: 'Số lượng', align: 'right', render: (r) => (r.qty ? fq(r.qty) : '') },
          { key: 'pr', label: 'Đơn giá', align: 'right', render: (r) => (r.price ? money(r.price) : '') },
          { key: 'a', label: 'Thành tiền', align: 'right', render: (r) => money(r.amount) },
        ]}
        foot={rets.length ? { d: <b>Tổng trả hàng</b>, a: <b>{money(retTotal)}</b> } : null} />
    </section>
    {costs && <section className="dbb-panel sbuy-extra">
      <div className="dbb-bar"><span>CHI PHÍ KHÁC {tag}</span>
        <span className="row gap-s" style={{ alignItems: 'center' }}>
          {can('chi_phi') && <Btn small icon="plus" onClick={() => setAdding(true)}>Ghi chi phí khác</Btn>}
          <b>{money(sum(costs))}</b></span></div>
      <Table dense rowKey="id" rows={costs} onRow={(r) => (!r.adjust ? open('expense', { id: r.id, service: true }) : r.code?.startsWith('VAY') && can('thu_chi') && setLoan({ id: r.id, code: r.code, day: r.day, amount: r.amount, note: r.description }))}
        empty={month ? `Chưa có chi phí khác trong tháng ${month}/${year}` : `Chưa có chi phí khác trong năm ${year}`}
        columns={[
          { key: 'd', label: 'Ngày', className: 'nowrap', render: (r) => dmy(r.day) },
          { key: 'n', label: 'Nội dung', render: (r) => <>{r.description || r.category}{r.adjust ? <div className="cell-sub">Ghi nợ theo sổ công nợ</div> : r.description && r.category !== 'Chi phí khác' && <div className="cell-sub">{r.category}</div>}</> },
          { key: 'c', label: 'Mã phiếu', className: 'nowrap', render: (r) => <span className="muted">{r.code}</span> },
          { key: 'a', label: 'Số tiền', align: 'right', render: (r) => <b>{money(r.amount)}</b> },
        ]}
        foot={costs.length ? { d: <b>Tổng</b>, a: <b>{money(sum(costs))}</b> } : null} />
    </section>}
  </>;
}
