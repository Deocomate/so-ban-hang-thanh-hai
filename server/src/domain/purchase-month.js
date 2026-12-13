// Báo cáo → Mua hàng & kho → Báo cáo tháng: hàng nhập của mọi nhà cung cấp theo từng tháng, cùng kiểu Báo cáo tháng bán hàng
// (mỗi lần nhập một nhóm; tình trạng TT; tiền vận chuyển, đơn vị, đã trả cước chưa), kèm trả hàng nhập và các khoản trả tiền NCC.
// Dữ liệu dùng chung: lần nhập giao thẳng cho khách lấy vận chuyển trên phiếu giao (như Báo cáo tháng bán hàng / Sổ công nợ);
// khoản trả tiền là phiếu chi trả NCC thật nên tự hiện ở Sổ công nợ và trang từng nhà cung cấp.
// Khoản vay của NCC: ghi nợ NCC (bảng opening_debts, mã VAY…) → cộng vào công nợ phải trả, tự hiện ở Sổ công nợ (mục Chi phí khác).
// Khoản ghi nợ chép từ sổ tay có chữ "vay" trong ghi chú cũng tính là khoản vay.
import { allN, oneN, one, run, insert, uuid, nowIso, num, rnd, asDate, fail, today, ctx } from '../lib/context.js';
import { requirePerm, checkDate, nextCode } from './access.js';
import { shipOfDeliveries, shipCarrierOptions } from './sales-month.js';
import { supplierEvents } from './receivables.js';
import { parsePayNote, isCompany, VAT_DIV } from './supplier-pays.js';

const sumExtra = (xs) => {
  let v = xs;
  if (typeof v === 'string') { try { v = JSON.parse(v || '[]'); } catch (e) { v = []; } }
  return (Array.isArray(v) ? v : []).reduce((t, x) => t + (Number(x.amount) || 0), 0);
};

// Lần nhập nào đã được trả đủ: tiền đã trả + trả hàng + giảm nợ cấn lần lượt vào nợ cũ nhất trước (theo sổ công nợ của NCC)
function paidReceipts(b, sid) {
  const ev = supplierEvents(b, sid);
  let pool = ev.filter((e) => e.amount < 0).reduce((t, e) => t - e.amount, 0);
  const out = {};
  for (const e of ev) {
    if (e.amount <= 0) continue;
    pool -= e.amount;
    if (e.key.startsWith('gr:')) out[e.key.slice(3)] = pool >= -0.5 ? 'da' : 'chua';
  }
  return out;
}

export function rpt_purchase_month(p) {
  const b = p.book_id;
  requirePerm(b, 'xem_nhap_hang');
  const year = Number(p.year) || Number(today().slice(0, 4));
  const o = { b, d1: `${year}-01-01`, d2: `${year}-12-31` };
  const lines = allN(`select x.id, g.id as receipt_id, g.code as receipt_code, g.receipt_date as day, po.id as po_id, po.code as po_code,
      s.id as supplier_id, s.name as supplier_name,
      coalesce(nullif(trim(l.customer_note), ''), c5.name, c2.name, c3.name) as customer_name,
      p.name as product_name, coalesce(nullif(l.unit_name, ''), p.unit) as unit, coalesce(nullif(l.unit_conv, 0), 1) as conv, x.qty as base_qty, x.unit_cost
    from goods_receipt_lines x join goods_receipts g on g.id = x.receipt_id join purchase_orders po on po.id = g.po_id join suppliers s on s.id = po.supplier_id
      join purchase_order_lines l on l.id = x.po_line_id join products p on p.id = x.product_id
      left join sales_orders so2 on so2.id = po.sales_order_id left join customers c2 on c2.id = so2.customer_id
      left join sales_orders so3 on so3.id = po.src_order_id left join customers c3 on c3.id = so3.customer_id
      left join deliveries gd on gd.id = g.delivery_id left join sales_orders so5 on so5.id = gd.order_id left join customers c5 on c5.id = so5.customer_id
    where g.book_id = @b and g.cancelled_at is null and g.receipt_date between @d1 and @d2
    order by g.receipt_date, g.created_at, g.code, l.line_no`, o).map(({ conv, base_qty, unit_cost, ...l }) => {
    const qty = rnd(base_qty / conv, 4); const amount = rnd(base_qty * unit_cost);
    return { ...l, qty, amount, price: qty ? rnd(amount / qty, 2) : 0 };
  });
  const rids = [...new Set(lines.map((l) => l.receipt_id))];
  const sids = [...new Set(lines.map((l) => l.supplier_id))];
  const auto = Object.assign({}, ...sids.map((sid) => paidReceipts(b, sid)));
  const groups = {};
  for (const id of rids) {
    const g = oneN(`select id, delivery_id, extra_costs, pay_status, ship_carrier, ship_paid from goods_receipts where id = @id`, { id });
    const extra = sumExtra(g.extra_costs);
    // Lần nhập giao thẳng cho khách: vận chuyển lưu trên phiếu giao (dùng chung Báo cáo tháng bán hàng); còn lại lưu trên phiếu nhập
    const si = g.delivery_id ? shipOfDeliveries([g.delivery_id]) : null;
    groups[id] = si
      ? { ship: rnd(extra + si.ship), carrier: si.carrier, carrier_auto: si.carrier_auto, ship_paid: si.ship_paid, ship_paid_auto: si.ship_paid_auto, delivery_ids: [g.delivery_id] }
      : { ship: rnd(extra), carrier: g.ship_carrier || null, carrier_auto: null, ship_paid: g.ship_paid || null, ship_paid_auto: null };
    Object.assign(groups[id], { receipt_ids: [id], pay_status: g.pay_status || null, pay_auto: auto[id] || 'chua' });
  }
  // Trả hàng nhập (giá trị đã trừ giảm giá của phiếu)
  const returns = allN(`select x.id, r.id as return_id, r.code, r.return_date as day, r.reason, s.id as supplier_id, s.name as supplier_name,
      p.name as product_name, coalesce(nullif(l.unit_name, ''), p.unit) as unit, coalesce(nullif(l.unit_conv, 0), 1) as conv, x.qty as base_qty, x.value
    from supplier_return_lines x join supplier_returns r on r.id = x.return_id join suppliers s on s.id = r.supplier_id join products p on p.id = x.product_id
      left join goods_receipt_lines gl on gl.id = x.receipt_line_id left join purchase_order_lines l on l.id = gl.po_line_id
    where r.book_id = @b and r.cancelled_at is null and r.return_date between @d1 and @d2
    order by s.name, r.return_date, r.created_at, r.code`, o).map(({ conv, base_qty, value, ...x }) => ({ ...x, qty: rnd(base_qty / conv, 4), amount: rnd(value) }));
  // Các khoản trả tiền NCC (phiếu chi trả NCC; NCC hoàn tiền ghi âm). Số chuyển / thực trả như bảng Thanh toán của Sổ công nợ (TK công ty trừ 8%)
  const pays = allN(`select py.id, py.code, py.pay_date as day, py.kind, py.amount, py.note, f.name as fund, s.id as supplier_id, s.name as supplier_name
    from payments py join funds f on f.id = py.fund_id join suppliers s on s.id = py.party_id
    where py.book_id = @b and py.party_type = 'ncc' and py.voided = 0 and py.kind in ('tra_ncc', 'ncc_hoan') and py.pay_date between @d1 and @d2
    order by py.pay_date, py.created_at`, o).map((r) => {
    const { gross, text } = parsePayNote(r.note);
    const sign = r.kind === 'ncc_hoan' ? -1 : 1;
    return { id: r.id, code: r.code, day: r.day, supplier_id: r.supplier_id, supplier_name: r.supplier_name, fund: r.fund, note: text || null,
      paid: sign * r.amount, amount: sign * (gross ?? (isCompany(r.fund) ? rnd(r.amount * VAT_DIV) : r.amount)), refund: sign < 0 };
  });
  const loans = allN(`select o.id, o.code, o.debt_date as day, o.amount, o.note, s.id as supplier_id, s.name as supplier_name
    from opening_debts o join suppliers s on s.id = o.party_id
    where o.book_id = @b and o.party_type = 'ncc' and o.amount > 0 and o.debt_date between @d1 and @d2
      and (o.code like 'VAY%' or lower(coalesce(o.note, '')) like '%vay%')
    order by o.debt_date, o.created_at`, o).map((x) => ({ ...x, amount: rnd(x.amount), own: x.code.startsWith('VAY') }));
  const suppliers = allN(`select id, name, balance from v_suppliers where book_id = @b and (active or balance <> 0) order by name`, o);
  return { year, lines, groups, returns, pays, loans, suppliers, carrier_options: shipCarrierOptions(b), vat_div: VAT_DIV };
}

// Ghi một khoản vay của nhà cung cấp: tăng công nợ phải trả NCC (trả lại bằng "Ghi khoản trả tiền" như trả tiền hàng)
export function create_supplier_loan(p) {
  const b = p.book_id;
  requirePerm(b, 'thu_chi');
  if (!one(`select 1 from suppliers where id = ? and book_id = ?`, p.supplier_id, b)) fail('Chưa chọn nhà cung cấp');
  const amount = rnd(num(p.amount));
  if (!amount || amount <= 0) fail('Số tiền vay phải lớn hơn 0');
  const d = asDate(p.date) || today();
  checkDate(b, d);
  const id = uuid(); const code = nextCode(b, 'VAY');
  const note = String(p.note || '').trim();
  insert('opening_debts', { id, book_id: b, code, party_type: 'ncc', party_id: p.supplier_id, amount, debt_date: d, due_date: null,
    note: note ? `Vay tiền: ${note}` : 'Vay tiền', created_by: ctx.uid, created_at: nowIso() });
  return { id, code };
}

// Sửa khoản vay đã ghi (ngày, số tiền, ghi chú). Đã có phiếu trả gắn vào thì không được giảm xuống dưới số đã trả.
export function update_supplier_loan(p) {
  const x = one(`select * from opening_debts where id = ?`, p.id);
  if (!x || !x.code.startsWith('VAY')) fail('Không tìm thấy khoản vay');
  requirePerm(x.book_id, 'thu_chi');
  checkDate(x.book_id, x.debt_date);
  const amount = rnd(num(p.amount));
  if (!amount || amount <= 0) fail('Số tiền vay phải lớn hơn 0');
  const d = asDate(p.date) || x.debt_date;
  checkDate(x.book_id, d);
  const paid = rnd(one(`select coalesce(sum(signed_amount), 0) as t from v_alloc_signed where doc_id = ?`, x.id).t);
  if (amount < paid) fail(`Khoản vay đã trả ${paid.toLocaleString('en-US')} — số tiền vay không được nhỏ hơn số đã trả`);
  const note = String(p.note || '').trim();
  run(`update opening_debts set amount = ?, debt_date = ?, note = ? where id = ?`, amount, d, note ? `Vay tiền: ${note}` : 'Vay tiền', x.id);
  return { id: x.id, code: x.code };
}

export function delete_supplier_loan(p) {
  const x = one(`select * from opening_debts where id = ?`, p.id);
  if (!x || !x.code.startsWith('VAY')) fail('Không tìm thấy khoản vay');
  requirePerm(x.book_id, 'thu_chi');
  checkDate(x.book_id, x.debt_date);
  if (one(`select 1 from v_alloc_signed where doc_id = ?`, x.id)) fail('Khoản vay đã có phiếu trả gắn vào — hãy hủy phiếu đó trước');
  run(`delete from opening_debts where id = ?`, x.id);
  return { ok: true };
}
