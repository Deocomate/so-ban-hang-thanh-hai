// Chi tiết một hóa đơn HD lập từ đơn đặt hàng (một đợt giao): đúng dòng hàng, số tiền, đã thu / còn nợ của riêng hóa đơn đó,
// dùng như một hóa đơn bán hàng thông thường (như KiotViet): thẻ Thông tin · Lịch sử thanh toán · Lịch sử trả hàng; sửa ngày bán,
// người bán, kênh bán (của đơn), ghi chú (của hóa đơn) rồi Lưu. Nút như KiotViet: Hủy · Sao chép · Xuất file … Chỉnh sửa · Lưu · Trả hàng · In
// (Chỉnh sửa = sửa riêng hóa đơn này trên màn hình bán hàng: số lượng, hàng, ngày, phí vận chuyển). Mã đặt hàng là liên kết sang đơn đặt hàng.
import React, { useState } from 'react';
import { useApp, useQ, useAction } from '../lib/store.jsx';
import { money, qty as fq, dmy, todayVN } from '../lib/format.js';
import { Btn, Pill, ErrorBox, Loading, Table, Modal, DateInput, ConfirmBtn, Tabs, Input, TextArea, Icon, Select, Field, Note, Check, useInline } from '../components/ui.jsx';
import { useSuppliers } from '../lib/lookups.js';
import { ChannelSelect } from '../components/ChannelSelect.jsx';
import { exportXlsx } from '../lib/excel.js';
import { OrderDetail } from './Sales.jsx';
import { invoiceMoney } from '../lib/pay-term.js';
import { usePriceBooks } from '../lib/lookups.js';
import { useKhCredits, withCredit } from '../lib/kh-debts.js';

const conv = (l) => l.unit_conv || 1;

export function OrderInvoiceDetail({ id, onClose }) {
  const { open, can, settings, toast } = useApp();
  const inline = useInline();
  const iq = useQ('order_invoices', [['id', 'eq', id]]);
  const lq = useQ('delivery_lines', [['delivery_id', 'eq', id]], 'id', 500);
  const rq = useQ('sales_returns', [['invoice_id', 'eq', id]], 'created_at', 200);
  const employees = useQ('employees', [['active', 'eq', 'true']], 'name', 500, can('ban_hang'));
  const priceBooks = usePriceBooks();
  const { run, busy } = useAction();
  const [tab, setTab] = useState('info');
  const [info, setInfo] = useState(null); // người bán / kênh bán / ghi chú đang sửa (nút Lưu)
  // Tiền cọc / trả theo đơn, phiếu thu chung của khách chưa gắn hóa đơn: trừ vào hóa đơn cũ nhất trước
  const cr = useKhCredits([['doc_id', 'eq', id]]);
  const inv = iq.data?.[0] && withCredit(iq.data[0], cr.map.get(id));
  const oq = useQ('sales_orders', [['id', 'eq', inv?.order_id]], 'id', 1, !!inv);
  const pq = useQ('doc_payments', [['doc_id', 'eq', inv?.order_id]], 'pay_date', 2000, !!inv);
  if (!inv) return <Modal title="Hóa đơn" onClose={onClose} size="lg">{iq.error ? <ErrorBox error={iq.error} /> : <Loading />}</Modal>;
  const lines = lq.data || [];
  const rets = rq.data || [];
  const live = inv.order_status !== 'huy';
  const canSell = can('ban_hang') && live;
  // Thành tiền theo giá bán trên hóa đơn (sau giảm giá dòng); giảm giá cả đơn chia cho hóa đơn này = chênh với doanh thu ghi sổ
  const gross = lines.reduce((s, l) => s + Math.round(l.qty * l.invoice_price), 0);
  const goods = lines.reduce((s, l) => s + (l.revenue || 0), 0);
  const orderDisc = Math.max(0, gross - goods);
  const cogs = lines.length && lines.every((l) => l.cogs !== null && l.cogs !== undefined) ? lines.reduce((s, l) => s + l.cogs, 0) : null;
  // Hàng trả lại (gồm VAT, sau phí trả hàng) lấy đúng số trong sổ; VAT = giá trị hóa đơn − tiền hàng − cước + hàng trả
  const back = Number(inv.returned_value) || 0;
  const vat = Math.max(0, inv.total - goods - inv.shipping_fee + back);
  const openOrder = () => { onClose(); open('order', { id: inv.order_id }); };
  // Tiền cọc đã nhận và các đợt thanh toán trên hóa đơn: hóa đơn duy nhất của đơn thanh toán trên hóa đơn tính mọi khoản của đơn
  const o = oq.data?.[0];
  const m = invoiceMoney(pq.data, { whole: !!o && o.pay_term !== 'don_lon' && o.delivery_count === 1, deliveryId: id });
  const payRows = [...m.deposits.map((p) => ({ ...p, label: 'Tiền cọc' })), ...m.payments.map((p) => ({ ...p, label: p.amount < 0 ? 'Hoàn tiền' : 'Thanh toán' }))];
  const cur = info || { staff: inv.staff || '', channel: inv.channel || '', note: inv.note || '' };
  const setCur = (k, v) => setInfo({ ...cur, [k]: v });
  const orderDirty = !!info && (cur.staff !== (inv.staff || '') || cur.channel !== (inv.channel || ''));
  const noteDirty = !!info && cur.note !== (inv.note || '');
  // Người bán, kênh bán là của đơn đặt hàng (mọi hóa đơn của đơn dùng chung, báo cáo theo nhân viên khớp nhau); ghi chú là của riêng hóa đơn
  const saveInfo = async () => {
    if (orderDirty && !(o && await run('update_order_info', { id: o.id, note: o.note || '', staff: cur.staff, channel: cur.channel }))) return;
    if (noteDirty && !(await run('update_delivery_info', { id, note: cur.note }))) return;
    setInfo(null);
    toast(`Đã lưu thông tin hóa đơn ${inv.code}${orderDirty ? ` (người bán, kênh bán đổi theo cả đơn ${inv.order_code})` : ''}`);
  };
  const exportInvoice = () => exportXlsx(`${inv.code}.xlsx`, [{ name: inv.code, rows: lines, columns: [
    { key: 'sku', label: 'Mã hàng' }, { key: 'product_name', label: 'Tên hàng' }, { label: 'ĐVT', get: (l) => l.unit_name || l.unit },
    { label: 'Số lượng', get: (l) => l.qty / conv(l) }, { label: 'Đơn giá', get: (l) => l.unit_price * conv(l) }, { key: 'discount_pct', label: 'Giảm giá %' },
    { label: 'Giá bán', get: (l) => l.invoice_price * conv(l) }, { label: 'Thành tiền', get: (l) => Math.round(l.qty * l.invoice_price) },
    { label: 'Đã trả', get: (l) => l.returned_qty / conv(l) }] }]);
  const staffNames = [...new Set([...(employees.data || []).map((e) => e.name), ...(settings.staff_names || [])].filter(Boolean))];
  return (
    <Modal title={inv.customer_name} onClose={onClose} size="xl"
      subtitle={<span className="row gap-s">{inline && <button type="button" className="icon-btn" title="Mở hóa đơn trong cửa sổ riêng" aria-label="Xem chi tiết hóa đơn"
        onClick={() => open('sale-invoice', { orderId: inv.order_id, deliveryId: id })}><Icon name="link" size={15} /></button>}
        {inv.code} · Hóa đơn của đơn đặt hàng {inv.order_code}
        <Pill tone={inv.debt > 0 ? (inv.paid > 0 ? 'warn' : 'bad') : 'good'}>{inv.debt > 0 ? (inv.paid > 0 ? 'Thanh toán một phần' : 'Chưa thanh toán') : 'Đã thanh toán đủ'}</Pill>
        {!live && <Pill tone="bad">Đơn đã hủy</Pill>}</span>}
      footer={<>
        {canSell && <ConfirmBtn icon="trash" busy={busy} onConfirm={async () => { if (await run('cancel_delivery', { id }, `Đã hủy hóa đơn ${inv.code} — hàng đã nhập lại kho`)) onClose(); }}>Hủy</ConfirmBtn>}
        {can('ban_hang') && <Btn icon="copy" onClick={() => { onClose(); open('order-form', { copy_id: inv.order_id, copy_delivery_id: id }); }}
          title="Tạo hóa đơn bán mới cùng khách, cùng hàng và giá của hóa đơn này">Sao chép</Btn>}
        <Btn icon="dl" onClick={exportInvoice}>Xuất file</Btn>
        <span className="grow" />
        {can('thu_tien') && live && inv.debt > 0 && <Btn kind="soft" icon="in" onClick={() => open('payment', { kind: 'thu_khach', party_id: inv.customer_id,
          alloc: { doc_type: 'hoa_don', doc_id: id, code: inv.code, amount: inv.debt } })}>Thu tiền</Btn>}
        {canSell && <Btn kind="primary" icon="edit" disabled={rets.length > 0} onClick={() => { onClose(); open('order-process', { id: inv.order_id, deliveryId: id }); }}
          title={rets.length ? `Hóa đơn ${inv.code} đã có hàng khách trả lại nên không sửa được` : `Sửa hàng, số lượng của riêng hóa đơn ${inv.code}`}>Chỉnh sửa</Btn>}
        {canSell && <Btn icon="check" busy={busy} disabled={!orderDirty && !noteDirty} onClick={saveInfo} title="Lưu người bán, kênh bán, ghi chú vừa sửa">Lưu</Btn>}
        <PurchaseFromInvoice orderId={inv.order_id} deliveryId={id} code={inv.code} date={inv.delivery_date} live={live} />
        {canSell && o && lines.some((l) => l.returnable_qty > 0) && <Btn icon="return" onClick={() => open('return', { order: o, deliveryId: id, invoiceCode: inv.code })}>Trả hàng</Btn>}
        <Btn icon="print" onClick={() => open('doc', { kind: 'delivery', id, type: 'hoa_don' })}>In</Btn>
      </>}>
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'info', label: 'Thông tin' },
        { value: 'pay', label: `Lịch sử thanh toán${payRows.length ? ` (${payRows.length})` : ''}` },
        ...(rets.length ? [{ value: 'ret', label: `Lịch sử trả hàng (${rets.length})` }] : []),
      ]} />
      {tab === 'info' && <>
        <div className="od-info">
          <label><span>Người tạo</span><b>{inv.created_by_name || '—'}</b></label>
          <label><span>Ngày bán</span>{canSell
            ? <DateInput value={inv.delivery_date} max={todayVN()} aria-label="Ngày bán"
              onChange={(v) => v && v !== inv.delivery_date && run('set_delivery_date', { id, date: v }, `Đã đổi ngày hóa đơn ${inv.code} sang ${dmy(v)}`)} />
            : <b>{dmy(inv.delivery_date)}</b>}</label>
          <label><span>Người bán</span>{canSell ? <><Input value={cur.staff} onChange={(v) => setCur('staff', v)} placeholder="Người bán" list="inv-staff-list" aria-label="Người bán" />
            <datalist id="inv-staff-list">{staffNames.map((x) => <option key={x} value={x} />)}</datalist></> : <b>{inv.staff || '—'}</b>}</label>
          <label><span>Kênh bán</span>{canSell ? <ChannelSelect value={cur.channel} onChange={(v) => setCur('channel', v || '')} extra={[inv.channel]} placeholder="Chọn kênh bán" aria-label="Kênh bán" /> : <b>{inv.channel || '—'}</b>}</label>
          <label><span>Bảng giá</span><b>{(o && ((priceBooks.data || []).find((b) => b.id === o.price_book_id)?.name
            || (o.price_level === 'cost' ? 'Giá vốn' : (settings.price_names || [])[(Number(o.price_level) || o.price_tier || 1) - 1]))) || 'Bảng giá chung'}</b></label>
          <label><span>Mã đặt hàng</span><a href="#" onClick={(e) => { e.preventDefault(); openOrder(); }}>{inv.order_code}</a></label>
          <label><span>Khách hàng</span><a href="#" onClick={(e) => { e.preventDefault(); open('party-detail', { type: 'kh', id: inv.customer_id }); }}>{inv.customer_name}{inv.customer_code ? ` (${inv.customer_code})` : ''}</a></label>
          {inv.customer_phone && <label><span>Điện thoại</span><b>{inv.customer_phone}</b></label>}
        </div>
        <ErrorBox error={lq.error} />
        <Table dense rows={lq.data} empty="Hóa đơn không có dòng hàng" columns={[
          { key: 'sku', label: 'Mã hàng', render: (l) => <a href="#" onClick={(e) => { e.preventDefault(); open('product-detail', { id: l.product_id }); }}>{l.sku}</a> },
          { key: 'n', label: 'Tên hàng', render: (l) => <div><div>{l.product_name}{l.unit ? ` (${l.unit_name || l.unit})` : ''}</div>{l.line_note && <div className="cell-sub"><i>{l.line_note}</i></div>}</div> },
          { key: 'q', label: 'Số lượng', align: 'right', render: (l) => <>{fq(l.qty / conv(l))}{l.returned_qty > 0 && <div className="cell-sub">trả {fq(l.returned_qty / conv(l))}</div>}</> },
          { key: 'pr', label: 'Đơn giá', align: 'right', render: (l) => money(l.unit_price * conv(l)) },
          { key: 'ck', label: 'Giảm giá', align: 'right', render: (l) => (l.discount_pct > 0 ? <>{money(l.unit_price * conv(l) * l.discount_pct / 100)}<div className="cell-sub">{fq(l.discount_pct)}%</div></> : '') },
          { key: 'gb', label: 'Giá bán', align: 'right', render: (l) => money(l.invoice_price * conv(l)) },
          { key: 't', label: 'Thành tiền', align: 'right', render: (l) => <b>{money(Math.round(l.qty * l.invoice_price))}</b> },
        ]} />
        <div className="od-foot">
          <div className="od-note">
            {canSell ? <TextArea rows={4} value={cur.note} onChange={(v) => setCur('note', v)} placeholder="Ghi chú hóa đơn…" aria-label="Ghi chú" />
              : <div className="od-note-text">{inv.note || <span className="muted">Không có ghi chú</span>}</div>}
          </div>
          <div className="totals od-totals">
            <span>Tổng tiền hàng ({lines.length})</span><span className="r">{money(gross)}</span>
            <span>Giảm giá hóa đơn</span><span className="r">{money(orderDisc)}</span>
            {inv.shipping_fee > 0 && <><span>Phí vận chuyển</span><span className="r">{money(inv.shipping_fee)}</span></>}
            {inv.vat_rate > 0 && <><span>VAT {fq(inv.vat_rate)}%</span><span className="r">{money(vat)}</span></>}
            {back > 0 && <><span>Khách trả lại hàng</span><span className="r">{money(back)}</span></>}
            <span>Khách cần trả</span><span className="r strong">{money(inv.total)}</span>
            {m.deposit !== 0 && <><span>Tiền cọc đã nhận</span><span className="r">{money(m.deposit)}</span></>}
            {m.payments.map((p, i) => <React.Fragment key={p.payment_id}><span>{p.amount < 0 ? 'Hoàn tiền' : `Thanh toán đợt ${i + 1}`} ({dmy(p.date)} · {p.code})</span><span className="r">{money(p.amount)}</span></React.Fragment>)}
            {inv.credited > 0 && <><span title="Tiền cọc / tiền khách trả cho đơn hoặc phiếu thu chung chưa gắn hóa đơn, trừ vào hóa đơn cũ nhất trước">Trừ từ tiền khách đã trả chưa gắn hóa đơn</span><span className="r">{money(inv.credited)}</span></>}
            <span>Khách đã trả</span><span className="r strong">{money(inv.paid)}</span>
            {inv.debt > 0 && <><span className="strong bad">Còn phải thanh toán</span><span className="r strong bad">{money(inv.debt)}</span></>}
            {inv.overdue_days > 0 && <><span className="bad">Quá hạn thanh toán</span><span className="r bad">{inv.overdue_days} ngày</span></>}
            {cogs !== null && <><span className="muted small">Giá vốn / lãi gộp</span><span className="r muted small">{money(cogs)} / {money(goods - cogs)}</span></>}
          </div>
        </div>
      </>}
      {tab === 'pay' && <Table dense rows={payRows} rowKey="code" empty="Chưa có phiếu thu nào cho hóa đơn này" onRow={(p) => open('pay-detail', { id: p.payment_id })} columns={[
        { key: 'c', label: 'Mã phiếu', render: (p) => <b>{p.code}</b> },
        { key: 'd', label: 'Thời gian', render: (p) => dmy(p.date) },
        { key: 'k', label: 'Loại', render: (p) => p.label },
        { key: 'f', label: 'Quỹ', render: (p) => p.fund_name || '—' },
        { key: 'v', label: 'Tiền thu / chi', align: 'right', render: (p) => <b>{money(p.amount)}</b> },
      ]} />}
      {tab === 'ret' && <Table dense rows={rets} onRow={(r) => open('sale-return', { id: r.id })} columns={[
        { key: 'c', label: 'Mã phiếu trả', render: (r) => <b>{r.code}</b> },
        { key: 'd', label: 'Ngày trả', render: (r) => dmy(r.return_date) },
        { key: 'l', label: 'Hàng trả', render: (r) => (r.lines || []).map((x) => `${x.sku} × ${fq(x.qty)}`).join('; ') },
        { key: 'v', label: 'Giá trị trả', align: 'right', render: (r) => money(r.revenue) },
      ]} />}
    </Modal>
  );
}

// Nút "Lập phiếu nhập hàng" ở chi tiết hóa đơn bán (hàng 100% nhập từ NCC): chọn nhà cung cấp và hàng lấy từ NCC đó → mở màn nhập hàng có sẵn
// đúng hàng, số lượng của hóa đơn (trừ phần đã tự nhập từ đơn đặt NCC giao thẳng và phần đã có phiếu nhập lập từ hóa đơn này), giá nhập theo
// lần nhập gần nhất từ NCC đó (chưa có thì giá nhập gần nhất / giá vốn).
// Một hóa đơn lấy hàng từ nhiều NCC: lập mỗi NCC một phiếu nhập; các phiếu đã lập hiện thành nút "Phiếu nhập PN…" để mở,
// còn hàng chưa có phiếu nhập thì có thêm nút "Phiếu nhập NCC khác".
export function PurchaseFromInvoice({ orderId, deliveryId, code, date, live }) {
  const { open, can, rpc, toast } = useApp();
  const [pick, setPick] = useState(false);
  const [sup, setSup] = useState('');
  const [rows, setRows] = useState(null);   // hàng còn chưa có phiếu nhập: { product_id, sku, name, unit, qty, on }
  const [busy, setBusy] = useState(false);
  const ok = can('nhap_hang');
  const pq = useQ('purchase_orders', deliveryId ? [['src_delivery_id', 'eq', deliveryId]] : [['src_order_id', 'eq', orderId]], 'created_at asc', 50, ok);
  const suppliers = useSuppliers();
  if (!ok) return null;
  const made = (pq.data || []).filter((x) => x.status !== 'huy');
  const lines = (g) => (typeof g.lines === 'string' ? JSON.parse(g.lines) : g.lines || []);
  // Hàng của hóa đơn (đơn vị cơ bản) còn chưa có phiếu nhập
  const remaining = async () => {
    const dls = deliveryId ? await rpc('q', { view: 'delivery_lines', filters: [['delivery_id', 'eq', deliveryId]], limit: 500 })
      : await rpc('q', { view: 'delivery_lines', filters: [['order_id', 'eq', orderId]], limit: 2000 });
    const dIds = [...new Set(dls.map((l) => l.delivery_id))];
    const auto = dIds.length ? await rpc('q', { view: 'receipts', filters: [['delivery_id', 'in', dIds]], limit: 500 }) : [];
    const pls = made.length ? await rpc('q', { view: 'purchase_order_lines', filters: [['po_id', 'in', made.map((x) => x.id)]], limit: 2000 }) : [];
    const need = new Map();
    for (const l of dls) {
      const r = need.get(l.product_id) || { product_id: l.product_id, sku: l.sku, name: l.product_name, unit: l.unit, qty: 0, on: true };
      r.qty += Number(l.qty || 0); need.set(l.product_id, r);
    }
    const minus = (pid, q) => { const r = need.get(pid); if (r) r.qty -= Number(q || 0); };
    // Phần đã tự nhập từ đơn đặt NCC khi NCC giao thẳng (không tính phiếu nhập lập từ hóa đơn này, trừ riêng ở dưới)
    const madeIds = new Set(made.map((x) => x.id));
    for (const g of auto.filter((x) => !x.cancelled_at && !madeIds.has(x.po_id))) for (const l of lines(g)) minus(l.product_id, l.qty);
    for (const l of pls) minus(l.product_id, l.eff_qty ?? l.qty);
    return [...need.values()].filter((r) => r.qty > 1e-9);
  };
  const start = async () => {
    setBusy(true);
    try {
      const r = await remaining();
      if (!r.length) { toast(`Hàng của hóa đơn ${code} đã có đủ phiếu nhập`, 'err'); return; }
      setRows(r); setSup(''); setPick(true);
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const go = async () => {
    if (!sup) { toast('Chưa chọn nhà cung cấp', 'err'); return; }
    const chosen = rows.filter((r) => r.on);
    if (!chosen.length) { toast('Chưa chọn hàng nào lấy từ nhà cung cấp này', 'err'); return; }
    setBusy(true);
    try {
      // Giá nhập gần nhất từ nhà cung cấp đã chọn
      const recs = await rpc('q', { view: 'receipts', filters: [['supplier_id', 'eq', sup]], order: 'receipt_date desc', limit: 300 });
      const price = new Map();
      for (const g of recs.filter((x) => !x.cancelled_at)) for (const l of lines(g)) if (!price.has(l.product_id)) price.set(l.product_id, l.unit_cost);
      setPick(false);
      open('po-form', { mode: 'nhap', supplier_id: sup, order_date: date, note: `Nhập hàng cho hóa đơn ${code}`,
        lines: chosen.map((r) => ({ product_id: r.product_id, qty: r.qty, unit_cost: price.get(r.product_id) ?? null })),
        src_order_id: deliveryId ? null : orderId, src_delivery_id: deliveryId || null });
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const many = made.length > 1;
  return <>
    {made.map((x) => <Btn key={x.id} icon="import" onClick={() => open('po', { id: x.id })}
      title={`Phiếu nhập đã lập cho hóa đơn ${code}${x.supplier_name ? ` — ${x.supplier_name}` : ''}`}>
      Phiếu nhập {x.code}{many && x.supplier_name ? ` · ${x.supplier_name}` : ''}</Btn>)}
    {live && pq.data && <Btn icon={made.length ? 'plus' : 'import'} busy={busy && !pick} onClick={start}
      title={made.length ? 'Hóa đơn lấy hàng từ nhiều nhà cung cấp: lập thêm phiếu nhập cho phần hàng chưa có phiếu nhập' : 'Lập phiếu nhập hàng từ nhà cung cấp với đúng hàng, số lượng của hóa đơn này'}>
      {made.length ? 'Phiếu nhập NCC khác' : 'Lập phiếu nhập hàng'}</Btn>}
    {pick && rows && <Modal title={`Lập phiếu nhập hàng cho hóa đơn ${code}`} size="sm" onClose={() => setPick(false)}
      footer={<><Btn onClick={() => setPick(false)}>Bỏ qua</Btn><Btn kind="primary" busy={busy} onClick={go}>Tiếp tục</Btn></>}>
      <Field label="Nhà cung cấp"><div className="row gap-s">
        <div className="grow"><Select value={sup} onChange={setSup} placeholder="Chọn nhà cung cấp" aria-label="Nhà cung cấp"
          options={(suppliers.data || []).map((x) => ({ value: x.id, label: `${x.name}${x.code ? ` (${x.code})` : ''}` }))} /></div>
        <Btn small icon="plus" title="Thêm nhà cung cấp mới" aria-label="Thêm nhà cung cấp mới" onClick={() => open('party', { type: 'ncc', onSaved: (r) => setSup(r.id) })} />
      </div></Field>
      <Field label="Hàng lấy từ nhà cung cấp này">
        <div style={{ display: 'grid', gap: 4 }}>
          {rows.map((r, i) => <Check key={r.product_id} checked={r.on} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, on: v } : x)))}>
            {r.sku} — {r.name} × {fq(r.qty)}{r.unit ? ` ${r.unit}` : ''}</Check>)}
        </div>
      </Field>
      <Note>Hóa đơn lấy hàng từ nhiều nhà cung cấp: chỉ đánh dấu hàng của nhà cung cấp này, bấm Tiếp tục rồi Hoàn thành. Phần hàng còn lại
        lập tiếp bằng nút "Phiếu nhập NCC khác". Giá nhập theo lần nhập gần nhất từ nhà cung cấp đã chọn — kiểm tra lại trước khi Hoàn thành.</Note>
    </Modal>}
  </>;
}

// Mở đúng chi tiết: hóa đơn HD của đơn đặt hàng (deliveryId) thì chi tiết hóa đơn đó; còn lại chi tiết đơn
export function SaleDetail({ orderId, deliveryId, onClose }) {
  return deliveryId ? <OrderInvoiceDetail id={deliveryId} onClose={onClose} /> : <OrderDetail id={orderId} onClose={onClose} />;
}
