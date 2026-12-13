// Báo cáo → Báo cáo tháng: hàng bán theo từng tháng, cùng kiểu bảng tính với Sổ công nợ NCC — mỗi lần giao hàng một nhóm
// (ngày, khách, tên hàng, số lượng, đơn giá, thành tiền), cột vận chuyển (cước, đơn vị vận chuyển, đã trả cước chưa),
// khách đã thanh toán chưa, tiền về đâu; kèm các phiếu khách trả hàng.
// Đơn vị vận chuyển / tình trạng thanh toán chọn tay lưu trên phiếu giao (hoặc phiếu nhập ở Sổ công nợ); trống = tự tính.
import { all, allN, oneN, run, val, fail, rnd, today, trimNz } from '../lib/context.js';
import { requirePerm, bookSettings } from './access.js';
import { carrierName } from '../lib/labels.js';

export const SHIP_CARRIER_OPTIONS = ['Xe nhà', 'Shopee Express', 'BEST Express', 'Viettel Post', 'Giao hàng tiết kiệm'];
const ST = ['da', 'chua'];
// Tình trạng TT của khách cho một lần giao (Báo cáo tháng): chưa trả, hoặc trả bằng hình thức / tài khoản nào
export const SALE_PAY_OPTIONS = ['Chưa TT', 'TT TM', 'CK Công ty', 'CK HKD', 'CK Mẹ', 'CK Mai'];
// Đoán hình thức theo tên quỹ đã nhận tiền (tiền mặt → TT TM; TK công ty / HKD / Mẹ / Mai → CK tương ứng)
export function payLabelOfFund(name) {
  const n = String(name || '').toLowerCase();
  if (/tiền mặt|tm/.test(n)) return 'TT TM';
  if (/công ty|cty/.test(n)) return 'CK Công ty';
  if (/hkd/.test(n)) return 'CK HKD';
  if (/mẹ/.test(n)) return 'CK Mẹ';
  if (/mai/.test(n)) return 'CK Mai';
  return null;
}

// Vận chuyển của các phiếu giao: cước (chuyến lái xe → vận đơn → phí vận chuyển trên hóa đơn), đơn vị và đã trả cước chưa (tự tính + chọn tay)
export function shipOfDeliveries(dids) {
  const ids = JSON.stringify(dids);
  if (!dids.length) return { ship: 0, carrier: null, carrier_auto: null, ship_paid: null, ship_paid_auto: null };
  const trips = allN(`select t.amount, dr.name as driver, e.id as exp_id, coalesce(ve.unpaid, 0) as unpaid from driver_trips t join drivers dr on dr.id = t.driver_id
      left join expenses e on e.id = t.expense_id left join v_expenses ve on ve.id = t.expense_id
    where t.delivery_id in (select value from json_each(@ids))`, { ids });
  const ships = allN(`select carrier, ship_fee from shipments where delivery_id in (select value from json_each(@ids)) and status <> 'da_huy'`, { ids });
  const fee = oneN(`select coalesce(sum(shipping_fee), 0) as v from deliveries where id in (select value from json_each(@ids))`, { ids }).v;
  const manual = oneN(`select max(ship_carrier) as c, max(ship_paid) as p from deliveries where id in (select value from json_each(@ids))`, { ids });
  let ship = fee; let auto = null; let paidAuto = null;
  if (trips.length) {
    ship = trips.reduce((t, x) => t + x.amount, 0);
    auto = [...new Set(trips.map((x) => `Xe ${x.driver}`))].join(', ');
    // Khoản phải trả lái xe là chi phí: trả đủ các chi phí đó → đã trả cước
    const owed = trips.filter((x) => x.exp_id);
    paidAuto = owed.length ? (owed.every((x) => x.unpaid <= 0.5) ? 'da' : 'chua') : null;
  } else if (ships.length) {
    const sf = ships.reduce((t, x) => t + x.ship_fee, 0);
    if (sf) ship = sf;
    auto = [...new Set(ships.map((x) => carrierName(x.carrier)))].join(', ');
  }
  return { ship: rnd(ship), carrier: manual.c || null, carrier_auto: auto, ship_paid: manual.p || null, ship_paid_auto: ship > 0 ? paidAuto : null };
}

export function shipCarrierOptions(b) {
  const o = bookSettings(b).ship_carrier_options;
  const base = Array.isArray(o) ? o : SHIP_CARRIER_OPTIONS;
  const drivers = all(`select name from drivers where book_id = ? and active = 1 order by name`, b).map((d) => `Xe ${d.name}`);
  return [...base, ...drivers.filter((d) => !base.some((x) => x.toLowerCase() === d.toLowerCase()))];
}

export function rpt_sales_month(p) {
  const b = p.book_id;
  requirePerm(b, 'xem_bao_cao');
  const year = Number(p.year) || Number(today().slice(0, 4));
  const o = { b, d1: `${year}-01-01`, d2: `${year}-12-31` };
  const lines = allN(`select x.id, d.id as delivery_id, d.code as delivery_code, d.delivery_date as day, so.id as order_id, so.code as order_code, so.kind,
      coalesce(c.name, 'Khách lẻ') as customer_name, p.name as product_name, coalesce(nullif(l.unit_name, ''), p.unit) as unit,
      coalesce(nullif(l.unit_conv, 0), 1) as conv, x.qty as base_qty, x.revenue
    from delivery_lines x join deliveries d on d.id = x.delivery_id join sales_orders so on so.id = d.order_id
      join sales_order_lines l on l.id = x.order_line_id join products p on p.id = x.product_id left join customers c on c.id = so.customer_id
    where d.book_id = @b and d.delivery_date between @d1 and @d2
    order by d.delivery_date, d.created_at, d.code, l.line_no`, o).map(({ conv, base_qty, revenue, ...l }) => {
    const qty = rnd(base_qty / conv, 4);
    return { ...l, qty, amount: rnd(revenue), price: qty ? rnd(revenue / qty, 2) : 0 };
  });
  const dels = [...new Set(lines.map((l) => l.delivery_id))];
  // Còn nợ theo chứng từ như sổ công nợ khách: đơn đặt hàng theo từng hóa đơn (phiếu giao), đơn bán sẵn theo cả đơn
  const debts = new Map(allN(`select doc_type, doc_id, total, paid_all, debt_left from v_kh_debts where book_id = @b and doc_type in ('hoa_don', 'don_ban')`, o)
    .map((x) => [`${x.doc_type}:${x.doc_id}`, x]));
  const groups = {};
  for (const id of dels) {
    const d = oneN(`select d.id, d.order_id, d.shipping_fee, d.pay_status, so.kind from deliveries d join sales_orders so on so.id = d.order_id where d.id = @id`, { id });
    const doc = d.kind === 'dat_hang' ? debts.get(`hoa_don:${id}`) : debts.get(`don_ban:${d.order_id}`);
    const goods = lines.filter((l) => l.delivery_id === id).reduce((t, l) => t + l.amount, 0);
    // Đơn bán sẵn giao nhiều lần: nợ tính cho cả đơn, mỗi lần giao chỉ ghi tình trạng của đơn
    const total = d.kind === 'dat_hang' && doc ? doc.total : goods + d.shipping_fee;
    const left = doc ? Math.max(doc.debt_left, 0) : 0;
    const funds = allN(`select f.name from payment_allocations a join payments py on py.id = a.payment_id join funds f on f.id = py.fund_id
      where a.doc_type = 'don_ban' and a.doc_id = @oid and py.voided = 0 and py.direction = 'thu' group by f.id order by sum(a.amount) desc`, { oid: d.order_id }).map((x) => x.name);
    groups[id] = { ...shipOfDeliveries([id]), total: rnd(total), debt: rnd(d.kind === 'dat_hang' ? left : Math.min(left, total)),
      // Bản cũ lưu 'da' / 'chua': 'chua' đọc là Chưa TT, 'da' coi như chưa chọn (lấy theo quỹ)
      pay_status: d.pay_status === 'chua' ? 'Chưa TT' : d.pay_status === 'da' ? null : d.pay_status || null,
      pay_auto: left > 0.5 ? 'Chưa TT' : funds.map(payLabelOfFund).find(Boolean) || 'Đã TT', funds };
  }
  const returns = allN(`select x.id, r.id as return_id, r.code, r.return_date as day, r.reason, so.id as order_id, coalesce(c.name, 'Khách lẻ') as customer_name,
      p.name as product_name, coalesce(nullif(l.unit_name, ''), p.unit) as unit, coalesce(nullif(l.unit_conv, 0), 1) as conv, x.qty as base_qty, x.revenue
    from sales_return_lines x join sales_returns r on r.id = x.return_id join sales_orders so on so.id = r.order_id
      join delivery_lines dl on dl.id = x.delivery_line_id join sales_order_lines l on l.id = dl.order_line_id
      join products p on p.id = x.product_id left join customers c on c.id = so.customer_id
    where r.book_id = @b and r.return_date between @d1 and @d2 order by r.return_date, r.created_at, r.code`, o)
    .map(({ conv, base_qty, revenue, ...x }) => ({ ...x, qty: rnd(base_qty / conv, 4), amount: rnd(revenue) }));
  return { year, lines, groups, returns, carrier_options: shipCarrierOptions(b), pay_options: SALE_PAY_OPTIONS };
}

const idList = (v) => [...new Set((Array.isArray(v) ? v : []).map(String))];

// Vận chuyển chọn tay: đơn vị vận chuyển / đã trả cước chưa, cho phiếu giao (bán hàng) hoặc phiếu nhập (Sổ công nợ). add_option: thêm đơn vị mới vào danh sách.
export function set_ship_info(p) {
  const b = p.book_id;
  const add = trimNz(p.add_option);
  if (add) {
    requirePerm(b, null);
    if (add.length > 60) fail('Tên quá dài');
    const s = bookSettings(b);
    const opts = Array.isArray(s.ship_carrier_options) ? s.ship_carrier_options : SHIP_CARRIER_OPTIONS;
    if (!shipCarrierOptions(b).some((x) => x.toLowerCase() === add.toLowerCase())) {
      run(`update books set settings = ? where id = ?`, { ...s, ship_carrier_options: [...opts, add] }, b);
    }
    if (p.delivery_ids === undefined && p.receipt_ids === undefined) return { ok: true, options: shipCarrierOptions(b) };
  }
  const dids = idList(p.delivery_ids); const rids = idList(p.receipt_ids);
  if (!dids.length && !rids.length) fail('Chưa chọn lần giao / lần nhập');
  if (dids.length + rids.length > 50) fail('Chọn quá nhiều phiếu');
  if (dids.length) requirePerm(b, 'ban_hang');
  if (rids.length) requirePerm(b, 'nhap_hang');
  if (dids.length && val(`select count(*) from deliveries where book_id = ? and id in (select value from json_each(?))`, b, JSON.stringify(dids)) !== dids.length) fail('Có phiếu giao không thuộc sổ này');
  if (rids.length && val(`select count(*) from goods_receipts where book_id = ? and id in (select value from json_each(?))`, b, JSON.stringify(rids)) !== rids.length) fail('Có phiếu nhập không thuộc sổ này');
  const sets = [];
  const args = [];
  if ('carrier' in p) {
    const c = trimNz(p.carrier);
    if (c && c.length > 60) fail('Tên quá dài');
    sets.push('ship_carrier = ?'); args.push(c || null);
  }
  if ('paid' in p) {
    if (p.paid && !ST.includes(p.paid)) fail('Tình trạng không hợp lệ');
    sets.push('ship_paid = ?'); args.push(p.paid || null);
  }
  if (!sets.length) fail('Chưa có gì để lưu');
  if (dids.length) run(`update deliveries set ${sets.join(', ')} where book_id = ? and id in (select value from json_each(?))`, ...args, b, JSON.stringify(dids));
  if (rids.length) run(`update goods_receipts set ${sets.join(', ')} where book_id = ? and id in (select value from json_each(?))`, ...args, b, JSON.stringify(rids));
  return { ok: true, options: shipCarrierOptions(b) };
}

// "Tình trạng TT" của khách cho một lần giao chọn tay (một trong SALE_PAY_OPTIONS); trống = tự tính theo công nợ và quỹ nhận tiền. Chỉ là đánh dấu, không đổi tiền.
export function set_sale_pay_status(p) {
  const b = p.book_id;
  requirePerm(b, 'ban_hang');
  const ids = idList(p.delivery_ids);
  if (!ids.length) fail('Chưa chọn lần giao');
  if (ids.length > 50) fail('Chọn quá nhiều phiếu giao');
  if (p.status && !SALE_PAY_OPTIONS.includes(p.status)) fail('Tình trạng không hợp lệ');
  if (val(`select count(*) from deliveries where book_id = ? and id in (select value from json_each(?))`, b, JSON.stringify(ids)) !== ids.length) fail('Có phiếu giao không thuộc sổ này');
  run(`update deliveries set pay_status = ? where book_id = ? and id in (select value from json_each(?))`, p.status || null, b, JSON.stringify(ids));
  return { ok: true, status: p.status || null };
}
