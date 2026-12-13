// Báo cáo → Mua hàng & kho → Báo cáo tháng: hàng nhập của mọi nhà cung cấp theo tháng, cùng kiểu Báo cáo tháng bán hàng (thêm cột NCC),
// rồi tổng hợp theo từng NCC, trả hàng theo NCC và các khoản trả tiền NCC (ghi thêm được: gom nhiều lần lấy hàng trả một lần).
// Khoản trả tiền là phiếu chi trả NCC thật → tự hiện ở Sổ công nợ / Thanh Hải Xưởng và trang nhà cung cấp.
// Khoản vay của NCC: ghi nợ NCC (cộng vào công nợ phải trả), trả lại bằng "Ghi khoản trả tiền".
import React, { useEffect, useMemo, useState } from 'react';
import { useApp, useRpcData, useAction } from '../lib/store.jsx';
import { useFunds } from '../lib/lookups.js';
import { money, qty as fq, dmy, todayVN } from '../lib/format.js';
import { exportXlsx } from '../lib/excel.js';
import { Btn, Select, Loading, ErrorBox, Table, Section, Modal, Field, Input, NumInput, DateInput } from '../components/ui.jsx';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const mOf = (x) => Number(x.day.slice(5, 7));
const sum = (list, k = 'amount') => list.reduce((t, x) => t + (x[k] || 0), 0);
const pad = (m) => String(m).padStart(2, '0');
const isCompany = (n) => /công ty|cty/i.test(n || '');

// Ghi một khoản trả tiền NCC. Chuyển từ TK công ty: thực trả = số chuyển ÷ 1,08 (như bảng Thanh toán của Sổ công nợ)
function PayForm({ suppliers, month, year, vatDiv, onClose }) {
  const funds = useFunds(true);
  const { run, busy } = useAction();
  const t = todayVN();
  const def = month && `${year}-${pad(month)}` < t.slice(0, 7) ? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) : t;
  const [f, setF] = useState({ supplier_id: '', date: def, fund_id: '', gross: null, note: '' });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  useEffect(() => { if (!f.fund_id && funds.data?.length) set('fund_id', funds.data[0].id); }, [funds.data]);
  const fund = (funds.data || []).find((x) => x.id === f.fund_id);
  const cty = isCompany(fund?.name);
  const paid = f.gross ? (cty ? Math.round(f.gross / vatDiv) : f.gross) : 0;
  const save = async () => {
    const note = f.note.trim();
    const r = await run('create_payment', { kind: 'tra_ncc', date: f.date, fund_id: f.fund_id, party_id: f.supplier_id, amount: paid,
      note: cty ? `${note || 'Trả tiền'} (chuyển ${money(f.gross)}, tính ${money(paid)} sau trừ 8%)` : note || null }, (x) => `Đã ghi khoản trả tiền ${x.code || ''}`);
    if (r) onClose();
  };
  return (
    <Modal title="Ghi khoản trả tiền nhà cung cấp" subtitle="Ghi một lần trả (có thể gom nhiều lần lấy hàng). Tự cập nhật vào Sổ công nợ và trang nhà cung cấp." onClose={onClose}
      footer={<><Btn onClick={onClose}>Thôi</Btn><Btn kind="primary" busy={busy} disabled={!f.supplier_id || !paid} onClick={save}>Lưu</Btn></>}>
      <div className="grid">
        <Field label="Nhà cung cấp" required wide><Select value={f.supplier_id} onChange={(v) => set('supplier_id', v)} placeholder="Chọn nhà cung cấp"
          options={suppliers.map((s) => ({ value: s.id, label: s.name + (s.balance > 0 ? ` — còn nợ ${money(s.balance)}` : '') }))} /></Field>
        <Field label="Ngày trả"><DateInput value={f.date} onChange={(v) => set('date', v)} max={t} /></Field>
        <Field label="Trả từ tài khoản"><Select value={f.fund_id} onChange={(v) => set('fund_id', v)} options={(funds.data || []).map((x) => ({ value: x.id, label: x.name }))} /></Field>
        <Field label="Số tiền chuyển" required><NumInput value={f.gross} onChange={(v) => set('gross', v)} /></Field>
        <Field label="Thực trả (trừ vào công nợ)" hint={cty ? 'TK công ty: tính sau trừ 8% (chia 1,08)' : 'Bằng số tiền chuyển'}><Input value={paid ? money(paid) : ''} readOnly /></Field>
        <Field label="Ghi chú" wide><Input value={f.note} onChange={(v) => set('note', v)} placeholder="vd. Trả gom hàng T11, tên khách…" /></Field>
      </div>
    </Modal>
  );
}

// Ghi một khoản vay của nhà cung cấp (cộng vào công nợ phải trả NCC).
// loan: sửa khoản vay đã ghi ({ id, code, day, amount, note, supplier_name }) — đổi được ngày, số tiền, ghi chú, hoặc xóa.
export function LoanForm({ suppliers, month, year, loan, onClose }) {
  const { run, busy } = useAction();
  const t = todayVN();
  const def = month && `${year}-${pad(month)}` < t.slice(0, 7) ? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) : t;
  const [f, setF] = useState(loan
    ? { supplier_id: '', date: loan.day, amount: loan.amount, note: (loan.note || '').replace(/^Vay tiền:?\s*/, '') }
    : { supplier_id: '', date: def, amount: null, note: '' });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const save = async () => {
    const r = loan
      ? await run('update_supplier_loan', { id: loan.id, date: f.date, amount: f.amount, note: f.note.trim() || null }, `Đã sửa khoản vay ${loan.code}`)
      : await run('create_supplier_loan', { supplier_id: f.supplier_id, date: f.date, amount: f.amount, note: f.note.trim() || null }, (x) => `Đã ghi khoản vay ${x.code || ''}`);
    if (r) onClose();
  };
  const remove = async () => {
    if (!window.confirm(`Xóa khoản vay ${loan.code} (${money(loan.amount)})${loan.supplier_name ? ' của ' + loan.supplier_name : ''}?`)) return;
    if (await run('delete_supplier_loan', { id: loan.id }, 'Đã xóa khoản vay')) onClose();
  };
  return (
    <Modal title={loan ? `Sửa khoản vay ${loan.code}` : 'Ghi khoản vay của nhà cung cấp'} subtitle="Số tiền vay được cộng vào công nợ phải trả nhà cung cấp. Khi trả lại, dùng nút Ghi khoản trả tiền." onClose={onClose}
      footer={<>{loan && <Btn kind="danger" icon="trash" busy={busy} onClick={remove}>Xóa khoản vay</Btn>}<span className="grow" />
        <Btn onClick={onClose}>Thôi</Btn><Btn kind="primary" busy={busy} disabled={(!loan && !f.supplier_id) || !(f.amount > 0)} onClick={save}>Lưu</Btn></>}>
      <div className="grid">
        {loan ? <Field label="Nhà cung cấp" wide><Input value={loan.supplier_name || ''} readOnly /></Field>
          : <Field label="Nhà cung cấp" required wide><Select value={f.supplier_id} onChange={(v) => set('supplier_id', v)} placeholder="Chọn nhà cung cấp"
            options={suppliers.map((s) => ({ value: s.id, label: s.name + (s.balance > 0 ? ` — còn nợ ${money(s.balance)}` : '') }))} /></Field>}
        <Field label="Ngày vay"><DateInput value={f.date} onChange={(v) => set('date', v)} max={t} /></Field>
        <Field label="Số tiền vay" required><NumInput value={f.amount} onChange={(v) => set('amount', v)} /></Field>
        <Field label="Ghi chú" wide><Input value={f.note} onChange={(v) => set('note', v)} placeholder="vd. Vay xoay vốn, hẹn trả T1…" /></Field>
      </div>
    </Modal>
  );
}

const Kpi = ({ label, value, sub, hero }) => (
  <div className={`kpi${hero ? ' key' : ''}`}><span className="kpi-label">{label}</span><span className="kpi-value">{money(value)}</span>{sub && <span className="kpi-sub">{sub}</span>}</div>
);

export function PurchaseMonthReport() {
  const { open, can, toast } = useApp();
  const [pdfBusy, setPdfBusy] = useState(false);
  const canBuy = can('nhap_hang');
  const today = todayVN();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [month, setMonth] = useState(Number(today.slice(5, 7))); // 0 = cả năm
  const [paying, setPaying] = useState(false);
  const [lending, setLending] = useState(false); // true = ghi mới, object = sửa khoản vay đó
  const { run: act } = useAction();
  const { data: d, error } = useRpcData('rpt_purchase_month', { year });
  const years = useMemo(() => Array.from({ length: 6 }, (_, i) => thisYear - i).map((y) => ({ value: y, label: `Năm ${y}` })), [thisYear]);
  const lines = d?.lines || [];
  const g = (id) => d?.groups?.[id] || { ship: 0, receipt_ids: [] };
  const stOf = (id) => g(id).pay_status || g(id).pay_auto;
  const shipSt = (id) => g(id).ship_paid || g(id).ship_paid_auto;
  const inP = (x) => !month || mOf(x) === month;
  const firsts = (ls) => ls.filter((l, i) => i === 0 || ls[i - 1].receipt_id !== l.receipt_id);
  const stat = (ls, rets, pays, lns = []) => {
    const fs = firsts(ls); const ids = fs.map((l) => l.receipt_id);
    return { goods: sum(ls), ship: ids.reduce((t, id) => t + g(id).ship, 0), ret: sum(rets), paid: sum(pays, 'paid'), loan: sum(lns), rcpts: ids.length,
      sups: new Set(fs.map((l) => l.supplier_id)).size, unpaid: ids.filter((id) => stOf(id) === 'chua').length,
      shipOwe: ids.filter((id) => shipSt(id) === 'chua').reduce((t, id) => t + g(id).ship, 0) };
  };
  const byMonth = useMemo(() => MONTHS.map((m) => {
    const ls = lines.filter((l) => mOf(l) === m);
    return { key: m, month: m, lines: ls, ...stat(ls, (d?.returns || []).filter((r) => mOf(r) === m), (d?.pays || []).filter((p) => mOf(p) === m), (d?.loans || []).filter((x) => mOf(x) === m)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [d]);
  const shown = month ? byMonth[month - 1].lines : lines;
  const rets = (d?.returns || []).filter(inP);
  const pays = (d?.pays || []).filter(inP);
  const loans = (d?.loans || []).filter(inP);
  const s = month ? byMonth[month - 1] : stat(lines, rets, pays, loans);
  const owe = (d?.suppliers || []).filter((x) => x.balance > 0);
  const tag = month ? `T${month}` : `năm ${year}`;
  const TAG = month ? `T${pad(month)}.${year}` : `NĂM ${year}`;
  let last = null;
  const rows = shown.map((l) => { const first = l.receipt_id !== last; last = l.receipt_id; return { ...l, first }; });
  const goodsOf = {};
  for (const l of shown) goodsOf[l.receipt_id] = (goodsOf[l.receipt_id] || 0) + l.amount;
  // Tổng hợp theo NCC trong kỳ đang xem
  const bySup = useMemo(() => {
    const m = new Map();
    const row = (id, name) => m.get(id) || m.set(id, { key: id, id, name, rcpts: 0, goods: 0, ship: 0, ret: 0, paid: 0, loan: 0 }).get(id);
    for (const l of firsts(shown)) { const r = row(l.supplier_id, l.supplier_name); r.rcpts += 1; r.ship += g(l.receipt_id).ship; }
    for (const l of shown) row(l.supplier_id, l.supplier_name).goods += l.amount;
    for (const x of rets) row(x.supplier_id, x.supplier_name).ret += x.amount;
    for (const p of pays) row(p.supplier_id, p.supplier_name).paid += p.paid;
    for (const x of loans) row(x.supplier_id, x.supplier_name).loan += x.amount;
    const bal = new Map((d?.suppliers || []).map((x) => [x.id, x.balance]));
    return [...m.values()].map((r) => ({ ...r, balance: bal.get(r.id) ?? 0 })).sort((a, b) => b.goods - a.goods);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, month]);
  let lastS = null;
  const retRows = [...rets].sort((a, b) => (a.supplier_name < b.supplier_name ? -1 : a.supplier_name > b.supplier_name ? 1 : 0))
    .map((r) => { const firstS = r.supplier_id !== lastS; lastS = r.supplier_id; return { ...r, firstS }; });

  const ex = (l, i, ls) => (i === 0 || ls[i - 1].receipt_id !== l.receipt_id
    ? { ...l, g_goods: sum(ls.filter((x) => x.receipt_id === l.receipt_id)) }
    : l);
  const cols = [{ key: 'day', label: 'Ngày', type: 'date' }, { key: 'supplier_name', label: 'Nhà cung cấp', width: 22 }, { key: 'customer_name', label: 'Khách hàng', width: 20 },
    { key: 'product_name', label: 'Tên hàng', width: 44 }, { key: 'unit', label: 'ĐVT' }, { key: 'qty', label: 'Số lượng' }, { key: 'price', label: 'Đơn giá' },
    { key: 'amount', label: 'Thành tiền', width: 14 }, { key: 'g_goods', label: 'Tổng tiền hàng', width: 14 },
    { key: 'receipt_code', label: 'Phiếu nhập' }];
  const doExport = () => exportXlsx(`bao-cao-thang-mua-hang-${year}.xlsx`, [
    { name: `Tổng hợp ${year}`, rows: byMonth.map((m) => ({ m: `Tháng ${m.month}`, rcpts: m.rcpts, goods: m.goods, ship: m.ship, ret: m.ret, loan: m.loan, paid: m.paid })),
      columns: [{ key: 'm', label: 'Tháng' }, { key: 'rcpts', label: 'Lần nhập' }, { key: 'goods', label: 'Tiền hàng', width: 16 }, { key: 'ship', label: 'Vận chuyển', width: 14 },
        { key: 'ret', label: 'Trả hàng', width: 14 }, { key: 'loan', label: 'Vay NCC', width: 16 }, { key: 'paid', label: 'Đã trả NCC', width: 16 }] },
    ...byMonth.filter((m) => m.lines.length).map((m) => ({ name: `T${pad(m.month)}.${year}`, rows: [...m.lines.map(ex), { product_name: 'TỔNG CỘNG', amount: m.goods, g_goods: m.goods }], columns: cols })),
    { name: 'Theo NCC', rows: bySup, columns: [{ key: 'name', label: 'Nhà cung cấp', width: 26 }, { key: 'rcpts', label: 'Lần nhập' }, { key: 'goods', label: 'Tiền hàng', width: 16 },
      { key: 'ship', label: 'Vận chuyển', width: 14 }, { key: 'ret', label: 'Trả hàng', width: 14 }, { key: 'loan', label: 'Vay', width: 16 }, { key: 'paid', label: 'Đã trả', width: 16 }, { key: 'balance', label: 'Còn nợ hiện tại', width: 16 }] },
    { name: 'Trả hàng', rows: d?.returns || [], columns: [{ key: 'supplier_name', label: 'Nhà cung cấp', width: 24 }, { key: 'day', label: 'Ngày', type: 'date' }, { key: 'code', label: 'Phiếu trả' },
      { key: 'product_name', label: 'Tên hàng', width: 44 }, { key: 'unit', label: 'ĐVT' }, { key: 'qty', label: 'Số lượng' }, { key: 'amount', label: 'Thành tiền', width: 14 }] },
    { name: 'Trả tiền NCC', rows: d?.pays || [], columns: [{ key: 'day', label: 'Ngày', type: 'date' }, { key: 'supplier_name', label: 'Nhà cung cấp', width: 24 }, { key: 'fund', label: 'Tài khoản', width: 16 },
      { key: 'amount', label: 'Số tiền chuyển', width: 16 }, { key: 'paid', label: 'Thực trả', width: 16 }, { key: 'note', label: 'Ghi chú', width: 30 }] },
    { name: 'Vay NCC', rows: d?.loans || [], columns: [{ key: 'day', label: 'Ngày', type: 'date' }, { key: 'supplier_name', label: 'Nhà cung cấp', width: 24 }, { key: 'code', label: 'Mã' },
      { key: 'amount', label: 'Số tiền vay', width: 16 }, { key: 'note', label: 'Ghi chú', width: 30 }] },
  ]);
  // Xuất PDF đúng tháng / cả năm đang xem: các ô tóm tắt và các bảng như trên trang
  const doPdf = async () => {
    setPdfBusy(true);
    try {
      const { reportPdf, downloadPdf, ORANGE } = await import('../lib/docs/report-pdf.js');
      const R = 'right'; const RED = '#c0392b'; const dash = (v, f = money) => (v ? f(v) : '—'); const b = (text, color) => ({ text, bold: true, color });
      const sections = [];
      if (month) {
        sections.push({ title: `NHẬP HÀNG ${TAG}`, total: money(s.goods), color: ORANGE, empty: `Không nhập hàng trong tháng ${month}/${year}`,
          columns: [{ h: 'Ngày', w: 40 }, { h: 'Nhà cung cấp', w: 125 }, { h: 'Tên hàng', w: '*' }, { h: 'ĐVT', w: 36 }, { h: 'Số lượng', w: 52, align: R }, { h: 'Đơn giá', w: 58, align: R }, { h: 'Thành tiền', w: 70, align: R }, { h: 'Tổng tiền hàng', w: 76, align: R }],
          rows: rows.map((r) => [r.first ? dmy(r.day).slice(0, 5) : '', r.first ? { text: [{ text: r.supplier_name || '', bold: true }, { text: `\n${r.customer_name ? `KH: ${r.customer_name}` : r.po_code || ''}`, fontSize: 8, color: '#666666' }] } : '',
            r.product_name, r.unit || '', fq(r.qty), money(r.price), money(r.amount), r.first ? b(money(goodsOf[r.receipt_id])) : '']),
          foot: [{ text: `Tổng tháng ${month}`, colSpan: 6 }, '', '', '', '', '', money(s.goods), money(s.goods)] });
      } else {
        sections.push({ title: `TỔNG HỢP 12 THÁNG NĂM ${year}`, total: money(s.goods), color: ORANGE,
          columns: [{ h: 'Tháng', w: '*' }, { h: 'Lần nhập', w: 60, align: R }, { h: 'Tiền hàng', w: 95, align: R }, { h: 'Vận chuyển', w: 85, align: R }, { h: 'Trả hàng', w: 85, align: R }, { h: 'Vay NCC', w: 85, align: R }, { h: 'Đã trả NCC', w: 95, align: R }],
          rows: byMonth.map((r) => [b(`Tháng ${r.month}`), dash(r.rcpts, fq), r.goods ? b(money(r.goods)) : '—', dash(r.ship), r.ret ? `−${money(r.ret)}` : '—', dash(r.loan), dash(r.paid)]),
          foot: [`Cả năm ${year}`, fq(sum(byMonth, 'rcpts')), money(sum(byMonth, 'goods')), money(sum(byMonth, 'ship')), `−${money(sum(byMonth, 'ret'))}`, money(sum(byMonth, 'loan')), money(sum(byMonth, 'paid'))] });
      }
      sections.push({ title: `TỔNG HỢP THEO NHÀ CUNG CẤP ${TAG}`, total: money(s.goods), empty: 'Không có nhập hàng, trả hàng, vay hay trả tiền trong kỳ này',
        columns: [{ h: 'Nhà cung cấp', w: '*' }, { h: 'Lần nhập', w: 55, align: R }, { h: 'Tiền hàng', w: 85, align: R }, { h: 'Tiền VC', w: 75, align: R }, { h: 'Trả hàng', w: 75, align: R }, { h: 'Vay', w: 75, align: R }, { h: 'Đã trả', w: 85, align: R }, { h: 'Còn nợ hiện tại', w: 90, align: R }],
        rows: bySup.map((r) => [b(r.name), dash(r.rcpts, fq), r.goods ? b(money(r.goods)) : '—', dash(r.ship), r.ret ? `−${money(r.ret)}` : '—', dash(r.loan), dash(r.paid), r.balance > 0 ? b(money(r.balance), RED) : 'Hết nợ']),
        foot: ['Tổng', fq(sum(bySup, 'rcpts')), money(sum(bySup, 'goods')), money(sum(bySup, 'ship')), `−${money(sum(bySup, 'ret'))}`, money(sum(bySup, 'loan')), money(sum(bySup, 'paid')), ''] });
      sections.push({ title: `TRẢ HÀNG THEO NHÀ CUNG CẤP ${TAG}`, total: s.ret ? `−${money(s.ret)}` : money(0), empty: month ? `Không trả hàng nhập trong tháng ${month}/${year}` : `Không trả hàng nhập trong năm ${year}`,
        columns: [{ h: 'Nhà cung cấp', w: 130 }, { h: 'Ngày', w: 55 }, { h: 'Phiếu trả', w: 70 }, { h: 'Tên hàng', w: '*' }, { h: 'ĐVT', w: 36 }, { h: 'Số lượng', w: 55, align: R }, { h: 'Thành tiền', w: 75, align: R }],
        rows: retRows.map((r) => [r.firstS ? b(r.supplier_name) : '', dmy(r.day), r.code, r.product_name, r.unit || '', fq(r.qty), money(r.amount)]),
        foot: [{ text: 'Tổng', colSpan: 6 }, '', '', '', '', '', money(s.ret)] });
      if (loans.length) sections.push({ title: `VAY TIỀN NHÀ CUNG CẤP ${TAG}`, total: money(s.loan),
        columns: [{ h: 'Ngày', w: 55 }, { h: 'Nhà cung cấp', w: 150 }, { h: 'Mã', w: 70 }, { h: 'Số tiền vay', w: 90, align: R }, { h: 'Ghi chú', w: '*' }],
        rows: loans.map((r) => [dmy(r.day), b(r.supplier_name), r.code, b(money(r.amount)), r.note || '']), foot: ['Tổng', '', '', money(s.loan), ''] });
      sections.push({ title: `TRẢ TIỀN NHÀ CUNG CẤP ${TAG}`, total: money(s.paid), empty: month ? `Chưa có khoản trả tiền NCC trong tháng ${month}/${year}` : `Chưa có khoản trả tiền NCC trong năm ${year}`,
        columns: [{ h: 'Ngày', w: 55 }, { h: 'Nhà cung cấp', w: 150 }, { h: 'Tài khoản', w: 100 }, { h: 'Số tiền chuyển', w: 85, align: R }, { h: 'Thực trả', w: 85, align: R }, { h: 'Ghi chú', w: '*' }],
        rows: pays.map((r) => [dmy(r.day), b(r.supplier_name), r.fund || '', money(r.amount), b(money(r.paid), r.refund ? RED : undefined), r.note || '']),
        foot: ['Tổng', '', '', money(sum(pays, 'amount')), money(s.paid), ''], note: 'Chuyển từ TK Công ty thì thực trả tính sau trừ 8%.' });
      const kpis = [[
        { label: `Tiền hàng nhập ${tag}`, value: s.goods, sub: `${fq(s.rcpts)} lần nhập · ${fq(s.sups)} nhà cung cấp` },
        { label: `Vận chuyển ${tag}`, value: s.ship, sub: s.shipOwe ? `Chưa trả cước ${money(s.shipOwe)}` : null },
        { label: `Đã trả NCC ${tag}`, value: s.paid, sub: [s.ret && `Trả hàng ${money(s.ret)}`, s.loan && `Vay ${money(s.loan)}`].filter(Boolean).join(' · ') || null },
        { hero: true, label: 'Còn nợ NCC (hiện tại)', value: sum(owe, 'balance'), sub: `${fq(owe.length)} nhà cung cấp còn nợ` },
      ]];
      const per = month ? `tháng ${month}/${year}` : `năm ${year}`;
      await downloadPdf(`bao-cao-thang-mua-hang-${month ? `T${pad(month)}-` : ''}${year}.pdf`,
        () => reportPdf({ title: `BÁO CÁO MUA HÀNG ${per.toUpperCase()}`, today, kpis, sections, footerText: `Báo cáo mua hàng ${per}` }), toast);
    } finally { setPdfBusy(false); }
  };

  return (
    <div className="stack">
      <div className="row gap-s wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="muted small">Hàng nhập của mọi nhà cung cấp theo lần nhập; tổng hợp, trả hàng và các khoản trả tiền theo từng nhà cung cấp.</div>
        <div className="row gap-s">
          <Select value={year} onChange={(v) => setYear(Number(v))} options={years} />
          {d && <Btn icon="dl" busy={pdfBusy} onClick={doPdf}>Xuất PDF</Btn>}
          {d && <Btn icon="dl" onClick={doExport}>Xuất Excel</Btn>}
        </div>
      </div>
      <ErrorBox error={error} />
      {paying && d && <PayForm suppliers={d.suppliers} month={month} year={year} vatDiv={d.vat_div || 1.08} onClose={() => setPaying(false)} />}
      {lending && d && <LoanForm suppliers={d.suppliers} month={month} year={year} loan={lending === true ? null : lending} onClose={() => setLending(false)} />}
      {!d && !error && <Loading />}
      {d && <>
        <div className="seg dbb-months" role="tablist">
          <button type="button" className={month === 0 ? 'on' : ''} onClick={() => setMonth(0)}>Cả năm</button>
          {MONTHS.map((m) => <button type="button" key={m} className={month === m ? 'on' : ''} onClick={() => setMonth(m)}>T{m}</button>)}
        </div>

        <section className="dbb-panel debt-sum">
          <div className="kpis kpis-4">
            <Kpi label={`Tiền hàng nhập ${tag}`} value={s.goods} sub={`${fq(s.rcpts)} lần nhập · ${fq(s.sups)} nhà cung cấp`} />
            <Kpi label={`Vận chuyển ${tag}`} value={s.ship} sub={s.shipOwe ? `Chưa trả cước ${money(s.shipOwe)}` : null} />
            <Kpi label={`Đã trả NCC ${tag}`} value={s.paid} sub={[s.ret && `Trả hàng ${money(s.ret)}`, s.loan && `Vay ${money(s.loan)}`].filter(Boolean).join(' · ') || null} />
            <Kpi hero label="Còn nợ NCC (hiện tại)" value={sum(owe, 'balance')} sub={`${fq(owe.length)} nhà cung cấp còn nợ`} />
          </div>
        </section>

        {month > 0 && (
          <section className="dbb-panel sbuy-month sm-fit">
            <div className="dbb-bar"><span>NHẬP HÀNG T{pad(month)}.{year}</span><b>{money(s.goods)}</b></div>
            <Table dense rowKey="id" rows={rows} onRow={(r) => open('po', { id: r.po_id })} empty={`Không nhập hàng trong tháng ${month}/${year}`}
              rowClass={(r) => (r.first ? 'sbuy-first' : '')}
              columns={[
                { key: 'd', label: 'Ngày', className: 'nowrap', render: (r) => (r.first ? dmy(r.day).slice(0, 5) : '') },
                { key: 'n', label: 'Nhà cung cấp', className: 'sm-cust', render: (r) => (r.first ? <button type="button" className="sm-link" title={`Xem phiếu nhập ${r.receipt_code}`}
                  onClick={(e) => { e.stopPropagation(); open('po', { id: r.po_id }); }}><b>{r.supplier_name}</b><span className="cell-sub">{r.customer_name ? `KH: ${r.customer_name}` : r.po_code}</span></button> : '') },
                { key: 'p', label: 'Tên hàng', className: 'sm-prod', render: (r) => r.product_name },
                { key: 'u', label: 'ĐVT', render: (r) => r.unit },
                { key: 'q', label: 'Số lượng', align: 'right', render: (r) => fq(r.qty) },
                { key: 'pr', label: 'Đơn giá', align: 'right', render: (r) => money(r.price) },
                { key: 'a', label: 'Thành tiền', align: 'right', render: (r) => money(r.amount) },
                { key: 'gt', label: 'Tổng tiền hàng', align: 'right', className: 'sbuy-g', render: (r) => (r.first ? <b>{money(goodsOf[r.receipt_id])}</b> : '') },
              ]}
              foot={rows.length ? { d: <b>Tổng tháng {month}</b>, a: <b>{money(s.goods)}</b>, gt: <b>{money(s.goods)}</b> } : null} />
          </section>
        )}

        {month === 0 && (
          <Section title={`Tổng hợp 12 tháng năm ${year}`} className="dbb-year">
            <div className="muted small">Bấm vào một tháng để xem chi tiết.</div>
            <Table dense rowKey="key" rows={byMonth} onRow={(r) => setMonth(r.month)} rowClass={(r) => (r.lines.length ? '' : 'dbb-empty')}
              columns={[
                { key: 'm', label: 'Tháng', render: (r) => <b>Tháng {r.month}</b> },
                { key: 'n', label: 'Lần nhập', align: 'right', render: (r) => (r.rcpts ? fq(r.rcpts) : '—') },
                { key: 'g', label: 'Tiền hàng', align: 'right', render: (r) => (r.goods ? <b>{money(r.goods)}</b> : '—') },
                { key: 's', label: 'Vận chuyển', align: 'right', render: (r) => (r.ship ? money(r.ship) : '—') },
                { key: 'r', label: 'Trả hàng', align: 'right', render: (r) => (r.ret ? `−${money(r.ret)}` : '—') },
                { key: 'l', label: 'Vay NCC', align: 'right', render: (r) => (r.loan ? money(r.loan) : '—') },
                { key: 'p', label: 'Đã trả NCC', align: 'right', render: (r) => (r.paid ? <span className="good">{money(r.paid)}</span> : '—') },
              ]}
              foot={{ m: <b>Cả năm {year}</b>, n: <b>{fq(sum(byMonth, 'rcpts'))}</b>, g: <b>{money(sum(byMonth, 'goods'))}</b>, s: <b>{money(sum(byMonth, 'ship'))}</b>,
                r: <b>−{money(sum(byMonth, 'ret'))}</b>, l: <b>{money(sum(byMonth, 'loan'))}</b>, p: <b>{money(sum(byMonth, 'paid'))}</b> }} />
          </Section>
        )}

        <section className="dbb-panel">
          <div className="dbb-bar"><span>TỔNG HỢP THEO NHÀ CUNG CẤP {TAG}</span><b>{money(s.goods)}</b></div>
          <Table dense rowKey="key" rows={bySup} onRow={(r) => open('party-detail', { type: 'ncc', id: r.id })} empty="Không có nhập hàng, trả hàng, vay hay trả tiền trong kỳ này"
            columns={[
              { key: 'n', label: 'Nhà cung cấp', render: (r) => <b>{r.name}</b> },
              { key: 'c', label: 'Lần nhập', align: 'right', render: (r) => (r.rcpts ? fq(r.rcpts) : '—') },
              { key: 'g', label: 'Tiền hàng', align: 'right', render: (r) => (r.goods ? <b>{money(r.goods)}</b> : '—') },
              { key: 's', label: 'Tiền VC', align: 'right', render: (r) => (r.ship ? money(r.ship) : '—') },
              { key: 'r', label: 'Trả hàng', align: 'right', render: (r) => (r.ret ? `−${money(r.ret)}` : '—') },
              { key: 'l', label: 'Vay', align: 'right', render: (r) => (r.loan ? money(r.loan) : '—') },
              { key: 'p', label: 'Đã trả', align: 'right', render: (r) => (r.paid ? <span className="good">{money(r.paid)}</span> : '—') },
              { key: 'b', label: 'Còn nợ hiện tại', align: 'right', render: (r) => (r.balance > 0 ? <b className="bad">{money(r.balance)}</b> : <span className="good">Hết nợ</span>) },
            ]}
            foot={bySup.length ? { n: <b>Tổng</b>, c: <b>{fq(sum(bySup, 'rcpts'))}</b>, g: <b>{money(sum(bySup, 'goods'))}</b>, s: <b>{money(sum(bySup, 'ship'))}</b>,
              r: <b>−{money(sum(bySup, 'ret'))}</b>, l: <b>{money(sum(bySup, 'loan'))}</b>, p: <b>{money(sum(bySup, 'paid'))}</b> } : null} />
        </section>

        <section className="dbb-panel sbuy-extra">
          <div className="dbb-bar"><span>TRẢ HÀNG THEO NHÀ CUNG CẤP {TAG}</span>
            <span className="row gap-s" style={{ alignItems: 'center' }}>
              {canBuy && <Btn small icon="return" onClick={() => open('po-return', {})}>Trả hàng</Btn>}
              <b>{s.ret ? `−${money(s.ret)}` : money(0)}</b></span></div>
          <Table dense rowKey="id" rows={retRows} onRow={(r) => open('sret', { id: r.return_id })} rowClass={(r) => (r.firstS ? 'sbuy-first' : '')}
            empty={month ? `Không trả hàng nhập trong tháng ${month}/${year}` : `Không trả hàng nhập trong năm ${year}`}
            columns={[
              { key: 'n', label: 'Nhà cung cấp', render: (r) => (r.firstS ? <b>{r.supplier_name}</b> : '') },
              { key: 'd', label: 'Ngày', className: 'nowrap', render: (r) => dmy(r.day) },
              { key: 'c', label: 'Phiếu trả', className: 'nowrap', render: (r) => <button type="button" className="sm-link" title={`Xem phiếu trả ${r.code}`}
                onClick={(e) => { e.stopPropagation(); open('sret', { id: r.return_id }); }}>{r.code}</button> },
              { key: 'p', label: 'Tên hàng', render: (r) => r.product_name },
              { key: 'u', label: 'ĐVT', render: (r) => r.unit },
              { key: 'q', label: 'Số lượng', align: 'right', render: (r) => fq(r.qty) },
              { key: 'a', label: 'Thành tiền', align: 'right', render: (r) => money(r.amount) },
            ]}
            foot={retRows.length ? { n: <b>Tổng</b>, a: <b>{money(s.ret)}</b> } : null} />
        </section>

        <section className="dbb-panel sbuy-extra">
          <div className="dbb-bar"><span>VAY TIỀN NHÀ CUNG CẤP {TAG}</span>
            <span className="row gap-s" style={{ alignItems: 'center' }}>
              {can('thu_chi') && <Btn small icon="plus" onClick={() => setLending(true)}>Ghi khoản vay</Btn>}
              <b>{money(s.loan)}</b></span></div>
          <Table dense rowKey="id" rows={loans} onRow={(r) => (r.own && can('thu_chi') ? setLending(r) : open('party-detail', { type: 'ncc', id: r.supplier_id }))}
            empty={month ? `Không có khoản vay NCC trong tháng ${month}/${year}` : `Không có khoản vay NCC trong năm ${year}`}
            columns={[
              { key: 'd', label: 'Ngày', className: 'nowrap', render: (r) => dmy(r.day) },
              { key: 'n', label: 'Nhà cung cấp', render: (r) => <b>{r.supplier_name}</b> },
              { key: 'c', label: 'Mã', className: 'nowrap', render: (r) => r.code },
              { key: 'a', label: 'Số tiền vay', align: 'right', render: (r) => <b>{money(r.amount)}</b> },
              { key: 't', label: 'Ghi chú', render: (r) => r.note || <span className="muted">—</span> },
              { key: 'x', label: '', render: (r) => (r.own && can('thu_chi') ? <Btn small title="Xóa khoản vay này" onClick={(e) => { e.stopPropagation();
                if (window.confirm(`Xóa khoản vay ${r.code} (${money(r.amount)}) của ${r.supplier_name}?`)) act('delete_supplier_loan', { id: r.id }, 'Đã xóa khoản vay'); }}>Xóa</Btn> : '') },
            ]}
            foot={loans.length ? { d: <b>Tổng</b>, a: <b>{money(s.loan)}</b> } : null} />
          <div className="muted small sbuy-pay-note">Khoản vay cộng vào công nợ phải trả nhà cung cấp (tự hiện ở Sổ công nợ). Khi trả lại tiền vay, dùng nút <b>Ghi khoản trả tiền</b> bên dưới.</div>
        </section>

        <section className="dbb-panel sbuy-pay">
          <div className="dbb-bar"><span>TRẢ TIỀN NHÀ CUNG CẤP {TAG}</span>
            <span className="row gap-s" style={{ alignItems: 'center' }}>
              {can('thu_chi') && <Btn small icon="plus" onClick={() => setPaying(true)}>Ghi khoản trả tiền</Btn>}
              <b>{money(s.paid)}</b></span></div>
          <Table dense rowKey="id" rows={pays} onRow={(r) => open('pay-detail', { id: r.id })} empty={month ? `Chưa có khoản trả tiền NCC trong tháng ${month}/${year}` : `Chưa có khoản trả tiền NCC trong năm ${year}`}
            columns={[
              { key: 'd', label: 'Ngày', className: 'nowrap', render: (r) => dmy(r.day) },
              { key: 'n', label: 'Nhà cung cấp', render: (r) => <b>{r.supplier_name}</b> },
              { key: 'f', label: 'Tài khoản', render: (r) => r.fund },
              { key: 'a', label: 'Số tiền chuyển', align: 'right', render: (r) => money(r.amount) },
              { key: 'p', label: 'Thực trả', align: 'right', render: (r) => <b className={r.refund ? 'bad' : ''}>{money(r.paid)}</b> },
              { key: 't', label: 'Ghi chú', render: (r) => r.note || <span className="muted">—</span> },
            ]}
            foot={pays.length ? { d: <b>Tổng</b>, a: <b>{money(sum(pays, 'amount'))}</b>, p: <b>{money(s.paid)}</b> } : null} />
          <div className="muted small sbuy-pay-note">Mỗi khoản là một phiếu chi trả nhà cung cấp: tự cập nhật vào Sổ công nợ / Thanh Hải Xưởng và trang nhà cung cấp.
            Chuyển từ <b>TK Công ty</b> thì thực trả tính sau trừ 8%.</div>
        </section>
      </>}
    </div>
  );
}
