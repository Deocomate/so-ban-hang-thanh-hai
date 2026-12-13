// Báo cáo: lãi lỗ theo kỳ, tổng quan, chi tiết từng con số, theo tháng / sản phẩm / nhóm, nhập-xuất-tồn, chi phí.
import { fail, one, all, oneN, allN, rnd, today, asDate, addMonths, monthStart, addDays, outRows } from '../lib/context.js';
import { requirePerm, can, bookSettings } from './access.js';
import { permLabel } from '../lib/labels.js';
import { shipOfDeliveries, shipCarrierOptions } from './sales-month.js';
import { BUY_FUND_OPTIONS } from './purchases.js';

// Số dư công nợ từng khách / NCC tại một ngày (+ họ nợ mình / mình nợ NCC ; − đã trả trước)
export const custBalances = (b, d) => allN(`select pid as party_id, sum(amt) as balance from (
    select party_id as pid, amount as amt from opening_debts where book_id = @b and party_type = 'kh' and debt_date <= @d
    union all
    select o.customer_id, x.revenue from delivery_lines x join deliveries d on d.id = x.delivery_id join sales_orders o on o.id = d.order_id
      where d.book_id = @b and d.delivery_date <= @d
    union all
    select o.customer_id, d.shipping_fee from deliveries d join sales_orders o on o.id = d.order_id where d.book_id = @b and d.delivery_date <= @d
    union all
    select o.customer_id, round(sum(x.revenue) * o.vat_rate / 100.0) from delivery_lines x join deliveries d on d.id = x.delivery_id join sales_orders o on o.id = d.order_id
      where d.book_id = @b and d.delivery_date <= @d and o.vat_rate > 0 group by o.id
    union all
    select o.customer_id, -round(sum(x.revenue) * o.vat_rate / 100.0) from sales_return_lines x join sales_returns r on r.id = x.return_id join sales_orders o on o.id = r.order_id
      where r.book_id = @b and r.return_date <= @d and o.vat_rate > 0 group by o.id
    union all
    select o.customer_id, -x.revenue from sales_return_lines x join sales_returns r on r.id = x.return_id join sales_orders o on o.id = r.order_id
      where r.book_id = @b and r.return_date <= @d
    union all
    select party_id, -debt_amount from v_pay_signed where book_id = @b and party_type = 'kh' and pay_date <= @d
  ) group by pid`, { b, d });

export const suppBalances = (b, d) => allN(`select pid as party_id, sum(amt) as balance from (
    select party_id as pid, amount as amt from opening_debts where book_id = @b and party_type = 'ncc' and debt_date <= @d
    union all
    select po.supplier_id, x.value from goods_receipt_lines x join goods_receipts g on g.id = x.receipt_id join purchase_orders po on po.id = g.po_id
      where g.book_id = @b and g.receipt_date <= @d and g.cancelled_at is null
    union all
    select r.supplier_id, -x.value from supplier_return_lines x join supplier_returns r on r.id = x.return_id
      where r.book_id = @b and r.return_date <= @d and r.cancelled_at is null
    union all
    select supplier_id, amount from expenses where book_id = @b and supplier_id is not null and voided = 0 and exp_date <= @d
    union all
    select party_id, -debt_amount from v_pay_signed where book_id = @b and party_type = 'ncc' and pay_date <= @d
  ) group by pid`, { b, d });

const rates = (b) => { const s = bookSettings(b); return { vat: Number(s.vat_rate ?? 0) || 0, pit: Number(s.pit_rate ?? 0) || 0 }; };

// Kết quả kinh doanh trong khoảng ngày (cách tính dùng chung cho Tổng quan, báo cáo tháng, báo cáo ngày)
export function calcPl(b, d1, d2) {
  const { vat: vatRate, pit: pitRate } = rates(b);
  const o = { b, d1, d2 };
  const del = oneN(`select coalesce(sum(x.revenue), 0) as rg, coalesce(sum(x.cogs), 0) as cg from delivery_lines x join deliveries d on d.id = x.delivery_id
    where d.book_id = @b and d.delivery_date between @d1 and @d2`, o);
  const rs = oneN(`select coalesce(sum(shipping_fee), 0) as v from deliveries where book_id = @b and delivery_date between @d1 and @d2`, o).v;
  // Như KiotViet: hàng trả trừ doanh thu theo đủ giá trị hàng trả, phí trả hàng khách chịu ghi riêng là thu nhập khác
  const ret = oneN(`select coalesce(sum(x.revenue + x.fee), 0) as rr, coalesce(sum(x.fee), 0) as fee, coalesce(sum(x.cogs), 0) as cg from sales_return_lines x join sales_returns r on r.id = x.return_id
    where r.book_id = @b and r.return_date between @d1 and @d2`, o);
  const cgx = oneN(`select coalesce(-sum(value), 0) as v from stock_moves where book_id = @b and doc_type = 'chenh_lech' and move_date between @d1 and @d2`, o).v;
  // Chi phí theo kỳ: khoản phân bổ dần (công cụ dụng cụ, tiền nhà trả trước…) chỉ tính phần của từng tháng
  const ex = oneN(`select coalesce(sum(amount), 0) as v from v_expense_alloc where book_id = @b and alloc_date between @d1 and @d2`, o).v;
  // Điều chỉnh kho tách hai chiều: dòng giảm là hao hụt (chi phí), dòng tăng (kiểm kê thừa) ghi riêng là chênh lệch kiểm kho tăng
  const adj = oneN(`select coalesce(-sum(l.value) filter (where l.value < 0), 0) as loss, coalesce(sum(l.value) filter (where l.value > 0), 0) as gain
    from stock_adjustment_lines l join stock_adjustments a on a.id = l.adjustment_id
    where a.book_id = @b and a.reason <> 'dau_ky' and a.adj_date between @d1 and @d2`, o);
  const loss = adj.loss; const gain = adj.gain;
  const cin = oneN(`select coalesce(sum(amount - fee), 0) as ci, coalesce(sum(amount - fee) filter (where kind = 'thu_khach'), 0) as cic
    from payments where book_id = @b and voided = 0 and direction = 'thu' and pay_date between @d1 and @d2`, o);
  const co = oneN(`select coalesce(sum(amount), 0) as v from payments where book_id = @b and voided = 0 and direction = 'chi' and pay_date between @d1 and @d2`, o).v;
  const rev = del.rg + rs - ret.rr;
  const vat = rnd(rev * vatRate);
  const cg = del.cg - ret.cg + cgx;
  const gp = rev - vat - cg;
  const pf = gp - ex - loss + gain + ret.fee;
  const pit = rnd(Math.max(pf, 0) * pitRate);
  return {
    revenue_goods: del.rg, revenue_shipping: rs, revenue_returns: ret.rr, return_fees: ret.fee, revenue: rev, vat, vat_rate: vatRate,
    revenue_net: rev - vat, cogs: cg, gross_profit: gp, gross_margin: rev - vat !== 0 ? rnd(gp / (rev - vat), 4) : null,
    expenses: ex, stock_loss: loss, stock_gain: gain, opex: ex + loss, profit: pf, pit_rate: pitRate, pit, profit_after_tax: pf - pit,
    cash_in: cin.ci, cash_in_customers: cin.cic, cash_out: co, net_cash: cin.ci - co,
  };
}

const COST_KEYS = ['cogs', 'gross_profit', 'gross_margin', 'stock_loss', 'stock_gain', 'opex', 'profit', 'pit', 'profit_after_tax', 'inventory_value', 'expenses'];
export function mask(b, r) {
  if (can(b, 'xem_gia_von')) return r;
  for (const k of COST_KEYS) if (k in r) r[k] = null;
  return r;
}
const needCost = (b) => { if (!can(b, 'xem_gia_von')) fail(`Bạn chưa được cấp quyền: ${permLabel('xem_gia_von')}`, 403); };
const period = (p) => ({ b: p.book_id, d1: asDate(p.from), d2: asDate(p.to) });

export function rpt_overview(p) {
  const { b, d1, d2 } = period(p);
  requirePerm(b, 'xem_bao_cao');
  const cb = custBalances(b, d2); const sb = suppBalances(b, d2);
  const pos = (rows) => rows.reduce((s, x) => s + (x.balance > 0 ? x.balance : 0), 0);
  const neg = (rows) => rows.reduce((s, x) => s + (x.balance < 0 ? -x.balance : 0), 0);
  const o = { b, d2 };
  const so = oneN(`select count(*) filter (where status = 'xac_nhan' and remaining_qty > 0) as open_orders,
      coalesce(sum(order_total - delivered_value - returned_value) filter (where status = 'xac_nhan' and remaining_qty > 0), 0) as open_orders_value,
      count(*) filter (where is_late) as late_orders, count(*) filter (where status = 'nhap') as draft_orders,
      count(*) filter (where kind = 'dat_hang' and status = 'xac_nhan' and remaining_qty > 0) as special_open
    from v_sales_orders where book_id = @b`, o);
  const po = oneN(`select count(*) filter (where status = 'xac_nhan' and remaining_qty > 0) as open_pos, count(*) filter (where is_late) as late_pos
    from v_purchase_orders where book_id = @b`, o);
  const r = {
    ...calcPl(b, d1, d2), from: d1, to: d2, today: today(),
    receivable: pos(cb), customer_prepaid: neg(cb), payable: pos(sb), supplier_prepaid: neg(sb),
    overdue_receivable: oneN(`select coalesce(sum(overdue), 0) as v from v_customers where book_id = @b`, o).v,
    overdue_payable: oneN(`select coalesce(sum(overdue), 0) as v from v_suppliers where book_id = @b`, o).v,
    inventory_value: oneN(`select coalesce(sum(value), 0) as v from stock_moves where book_id = @b and move_date <= @d2`, o).v,
    inventory_qty: oneN(`select coalesce(sum(qty), 0) as v from stock_moves where book_id = @b and move_date <= @d2`, o).v,
    fund_balance: oneN(`select coalesce(sum(opening_balance), 0) as v from funds where book_id = @b`, o).v
      + oneN(`select coalesce(sum(amount), 0) as v from v_fund_moves where book_id = @b and pay_date <= @d2`, o).v,
    ...so, ...po,
    low_stock: oneN(`select count(*) as v from v_products where book_id = @b and is_low`, o).v,
    can_cost: can(b, 'xem_gia_von'),
  };
  return mask(b, r);
}

// Danh sách giao dịch tạo nên một con số trên Tổng quan
export function rpt_drill(p) {
  const { b, d1, d2 } = period(p); const m = p.metric;
  requirePerm(b, 'xem_bao_cao');
  const cost = can(b, 'xem_gia_von');
  if (['cogs', 'gross_profit', 'opex', 'stock_loss', 'stock_gain', 'inventory', 'profit'].includes(m) && !cost) needCost(b);
  const vat = rates(b).vat;
  const o = { b, d1, d2 };
  if (['revenue', 'revenue_net', 'vat', 'cogs', 'gross_profit', 'profit'].includes(m)) {
    const rows = allN(`select * from (
        select d.delivery_date as date, d.code, 'Giao hàng' as label, c.name as party, o.code as ref, 'giao' as doc_type, d.order_id as doc_id,
          coalesce(x.rev, 0) + d.shipping_fee as revenue, coalesce(x.cg, 0) as cogs
        from deliveries d join sales_orders o on o.id = d.order_id left join customers c on c.id = o.customer_id
        left join (select delivery_id, sum(revenue) as rev, sum(cogs) as cg from delivery_lines group by delivery_id) x on x.delivery_id = d.id
        where d.book_id = @b and d.delivery_date between @d1 and @d2
        union all
        select r.return_date, r.code, 'Khách trả hàng', c.name, o.code, 'tra_hang', r.order_id, -coalesce(x.rev, 0), -coalesce(x.cg, 0)
        from sales_returns r join sales_orders o on o.id = r.order_id left join customers c on c.id = o.customer_id
        left join (select return_id, sum(revenue + fee) as rev, sum(cogs) as cg from sales_return_lines group by return_id) x on x.return_id = r.id
        where r.book_id = @b and r.return_date between @d1 and @d2
        union all
        select move_date, doc_code, 'Chênh lệch giá vốn', null, null, doc_type, doc_id, 0, -value
        from stock_moves where book_id = @b and doc_type = 'chenh_lech' and move_date between @d1 and @d2
      ) order by date, code`, o);
    return rows.map(({ revenue, cogs, ...s }) => {
      const v = rnd(revenue * vat);
      const amount = m === 'revenue' ? revenue : m === 'vat' ? v : m === 'revenue_net' ? revenue - v : m === 'cogs' ? cogs : revenue - v - cogs;
      return { ...s, amount };
    });
  }
  if (['opex', 'expenses', 'stock_loss', 'stock_gain'].includes(m)) {
    return allN(`select * from (
        select ea.alloc_date as date, ea.code, ea.expense_group || ' · ' || ea.category
            || case when ea.alloc_months > 1 then ' (phân bổ ' || ea.part_no || '/' || ea.alloc_months || ')' else '' end as label,
          coalesce(ea.supplier_name, ea.description) as party, ea.description as ref, 'chi_phi' as doc_type, ea.expense_id as doc_id, ea.amount
        from v_expense_alloc ea where ea.book_id = @b and ea.alloc_date between @d1 and @d2 and @m not in ('stock_loss', 'stock_gain') and (@g is null or ea.expense_group = @g)
        union all
        select a.adj_date, a.code, case when @m = 'stock_gain' then 'Kiểm kho tăng: ' || v.reason_label when a.reason = 'noi_bo' then 'Xuất dùng nội bộ: ' || coalesce(a.purpose, '')
            else 'Hao hụt kho: ' || v.reason_label end,
          null, a.note, 'dieu_chinh', a.id, case when @m = 'stock_gain' then x.gain else x.loss end
        from stock_adjustments a join v_adjustments v on v.id = a.id
        join (select adjustment_id, coalesce(-sum(value) filter (where value < 0), 0) as loss, coalesce(sum(value) filter (where value > 0), 0) as gain
          from stock_adjustment_lines group by adjustment_id) x on x.adjustment_id = a.id
        where a.book_id = @b and a.reason <> 'dau_ky' and a.adj_date between @d1 and @d2 and @m <> 'expenses' and @cost
          and (case when @m = 'stock_gain' then x.gain else x.loss end) > 0
          and (@g is null or @g = case when a.reason = 'noi_bo' then 'Xuất dùng nội bộ' else 'Hao hụt kho' end)
      ) order by date, code`, { ...o, m, cost, g: p.group || null });
  }
  if (['cash_in', 'cash_out'].includes(m)) {
    return allN(`select pay_date as date, code, kind_label as label, coalesce(party_name, note) as party, fund_name as ref, 'thu_chi' as doc_type, id as doc_id,
        cash_amount as amount from v_payments where book_id = @b and voided = 0 and pay_date between @d1 and @d2 and direction = @dir
      order by date, code`, { ...o, dir: m === 'cash_in' ? 'thu' : 'chi' });
  }
  if (['receivable', 'customer_prepaid', 'payable', 'supplier_prepaid'].includes(m)) {
    const isCust = ['receivable', 'customer_prepaid'].includes(m); const positive = ['receivable', 'payable'].includes(m);
    const tbl = isCust ? 'customers' : 'suppliers';
    const rows = [];
    for (const x of isCust ? custBalances(b, d2) : suppBalances(b, d2)) {
      if (positive ? !(x.balance > 0) : !(x.balance < 0)) continue;
      const c = one(`select id, code, name, phone from ${tbl} where id = ?`, x.party_id);
      if (!c) continue;
      rows.push({ date: d2, code: c.code, label: isCust ? 'Khách hàng' : 'Nhà cung cấp', party: c.name, ref: c.phone, doc_type: isCust ? 'khach_hang' : 'ncc',
        doc_id: c.id, amount: positive ? x.balance : -x.balance });
    }
    return rows.sort((a, z) => z.amount - a.amount);
  }
  if (m === 'overdue_receivable' || m === 'overdue_payable') {
    const kh = m === 'overdue_receivable';
    return allN(kh ? `select * from (
        select pay_due_date as date, code, 'Quá hạn ' || overdue_days || ' ngày' as label, customer_name as party, null as ref,
          'don_ban' as doc_type, id as doc_id, receivable as amount, overdue_days as days
        from v_sales_orders where book_id = @b and overdue_days > 0 and receivable > 0
        union all
        select due_date, code, 'Nợ đầu kỳ quá hạn ' || overdue_days || ' ngày', party_name, null, 'no_dau_ky', id, remaining, overdue_days
        from v_opening_debts where book_id = @b and party_type = 'kh' and overdue_days > 0) order by days desc`
      : `select * from (
        select pay_due_date as date, code, 'Quá hạn ' || overdue_days || ' ngày' as label, supplier_name as party, null as ref,
          'don_mua' as doc_type, id as doc_id, payable as amount, overdue_days as days
        from v_purchase_orders where book_id = @b and overdue_days > 0 and payable > 0
        union all
        select due_date, code, 'Nợ đầu kỳ quá hạn ' || overdue_days || ' ngày', party_name, null, 'no_dau_ky', id, remaining, overdue_days
        from v_opening_debts where book_id = @b and party_type = 'ncc' and overdue_days > 0) order by days desc`, { b });
  }
  if (m === 'inventory') {
    return allN(`select @d2 as date, p.sku as code, p.name as label, p.category as party, p.unit as ref, 'san_pham' as doc_type, p.id as doc_id,
        sum(m2.value) as amount, sum(m2.qty) as qty
      from stock_moves m2 join products p on p.id = m2.product_id
      where m2.book_id = @b and m2.move_date <= @d2 group by p.id having sum(m2.qty) <> 0 or sum(m2.value) <> 0 order by amount desc`, { b, d2 });
  }
  if (['open_orders', 'late_orders', 'special_open'].includes(m)) {
    return allN(`select coalesce(due_date, order_date) as date, code, progress as label, customer_name as party, channel as ref, 'don_ban' as doc_type, id as doc_id,
        order_total - delivered_value - returned_value as amount
      from v_sales_orders where book_id = @b and status = 'xac_nhan' and remaining_qty > 0
        and (@m = 'open_orders' or (@m = 'late_orders' and is_late) or (@m = 'special_open' and kind = 'dat_hang'))
      order by date nulls last`, { b, m });
  }
  if (['open_pos', 'late_pos'].includes(m)) {
    return allN(`select coalesce(expected_date, order_date) as date, code, progress as label, supplier_name as party, sales_order_code as ref,
        'don_mua' as doc_type, id as doc_id, order_total as amount
      from v_purchase_orders where book_id = @b and status = 'xac_nhan' and remaining_qty > 0 and (@m = 'open_pos' or is_late)
      order by date nulls last`, { b, m });
  }
  if (m === 'low_stock') {
    return allN(`select null as date, sku as code, name as label, category as party, unit as ref, 'san_pham' as doc_type, id as doc_id,
        available as amount, low_stock as qty from v_products where book_id = @b and is_low order by amount`, { b });
  }
  return fail(`Chỉ tiêu "${m}" không có chi tiết`);
}

export function rpt_monthly(p) {
  const { b, d2 } = period(p);
  requirePerm(b, 'xem_bao_cao');
  const r = [];
  for (let d = monthStart(asDate(p.from)), n = 0; d <= d2 && n < 36; d = addMonths(d, 1), n++) {
    r.push(mask(b, { ...calcPl(b, d, addDays(addMonths(d, 1), -1)), month: d }));
  }
  return r;
}

// Doanh số theo dòng hàng đã giao trừ hàng trả trong kỳ
const SOLD = `select dl.product_id, dl.qty, dl.revenue, dl.cogs, d.order_id from delivery_lines dl join deliveries d on d.id = dl.delivery_id
    where d.book_id = @b and d.delivery_date between @d1 and @d2
  union all
  select rl.product_id, -rl.qty, -(rl.revenue + rl.fee), -rl.cogs, r.order_id from sales_return_lines rl join sales_returns r on r.id = rl.return_id
    where r.book_id = @b and r.return_date between @d1 and @d2`;

export function rpt_products(p) {
  const { b, d1, d2 } = period(p);
  requirePerm(b, 'xem_bao_cao');
  const cost = can(b, 'xem_gia_von'); const vat = rates(b).vat;
  return outRows(allN(`select p.id, p.sku, p.name, p.category, p.unit, p.is_kit, sum(x.qty) as qty, sum(x.revenue) as revenue, sum(x.cogs) as cogs,
      count(distinct x.order_id) as orders
    from (${SOLD}) x join products p on p.id = x.product_id group by p.id order by revenue desc`, { b, d1, d2 }))
    .map((r) => ({ ...r, cogs: cost ? r.cogs : null, profit: cost ? r.revenue - rnd(r.revenue * vat) - r.cogs : null }));
}

export function rpt_groups(p) {
  const { b, d1, d2 } = period(p); const g = p.by;
  requirePerm(b, 'xem_bao_cao');
  const expr = { channel: `coalesce(o.channel, '(không ghi kênh)')`, customer: 'c.name', category: `coalesce(pr.category, '(chưa phân loại)')`,
    staff: `coalesce(o.staff, '(không ghi)')` }[g];
  if (!expr) fail('Nhóm báo cáo không hợp lệ');
  const cost = can(b, 'xem_gia_von'); const vat = rates(b).vat;
  return allN(`select ${expr} as name, sum(x.revenue) as revenue, sum(x.cogs) as cogs, count(distinct o.id) as orders, sum(x.qty) as qty
    from (${SOLD}
      union all
      select null, 0, d.shipping_fee, 0, d.order_id from deliveries d where d.book_id = @b and d.delivery_date between @d1 and @d2 and d.shipping_fee <> 0
    ) x join sales_orders o on o.id = x.order_id left join customers c on c.id = o.customer_id
    left join products pr on pr.id = x.product_id
    group by 1 order by revenue desc`, { b, d1, d2 })
    .map((r) => ({ name: r.name, revenue: r.revenue, cogs: cost ? r.cogs : null, profit: cost ? r.revenue - rnd(r.revenue * vat) - r.cogs : null,
      orders: r.orders, qty: r.qty }));
}

export function rpt_stock(p) {
  const { b, d1, d2 } = period(p);
  requirePerm(b, null);
  const cost = can(b, 'xem_gia_von');
  const OPEN = `(m.move_date < @d1 or (m.doc_type = 'dau_ky' and m.move_date <= @d2))`;
  const IN = `(m.doc_type in ('nhap','tra_ncc') and m.move_date between @d1 and @d2)`;
  const SOLDF = `(m.doc_type in ('giao','tra_hang') and m.move_date between @d1 and @d2)`;
  const ADJ = `(m.doc_type in ('dieu_chinh','san_xuat','chenh_lech','danh_gia_lai','sua_gia_von') and m.move_date between @d1 and @d2)`;
  const CLOSE = `(m.move_date <= @d2)`;
  const rows = allN(`select p.id, p.sku, p.name, p.unit, p.category,
      coalesce(sum(m.qty) filter (where ${OPEN}), 0) as open_qty, coalesce(sum(m.qty) filter (where ${IN}), 0) as in_qty,
      coalesce(-sum(m.qty) filter (where ${SOLDF}), 0) as sold_qty, coalesce(sum(m.qty) filter (where ${ADJ}), 0) as adj_qty,
      coalesce(sum(m.qty) filter (where ${CLOSE}), 0) as close_qty,
      coalesce(sum(m.value) filter (where ${OPEN}), 0) as open_value, coalesce(sum(m.value) filter (where ${IN}), 0) as in_value,
      coalesce(-sum(m.value) filter (where ${SOLDF}), 0) as sold_value, coalesce(sum(m.value) filter (where ${ADJ}), 0) as adj_value,
      coalesce(sum(m.value) filter (where ${CLOSE}), 0) as close_value
    from products p left join stock_moves m on m.product_id = p.id
    where p.book_id = @b and p.is_kit = 0 group by p.id order by p.sku`, { b, d1, d2 });
  if (!cost) for (const r of rows) for (const k of ['open_value', 'in_value', 'sold_value', 'adj_value', 'close_value']) r[k] = null;
  return rows;
}

// p = {book_id, from, to, by?: 'item' (mặc định, theo nhóm + khoản mục) | 'month' (theo nhóm × tháng)}
export function rpt_expenses(p) {
  const { b, d1, d2 } = period(p);
  requirePerm(b, 'xem_bao_cao');
  needCost(b);
  if ((p.by || 'item') === 'month') {
    return allN(`select * from (
        select expense_group as grp, date(alloc_date, 'start of month') as month, sum(amount) as amount
          from v_expense_alloc where book_id = @b and alloc_date between @d1 and @d2 group by 1, 2
        union all
        select case when a.reason = 'noi_bo' then 'Xuất dùng nội bộ' else 'Hao hụt kho' end, date(a.adj_date, 'start of month'), -sum(l.value)
          from stock_adjustment_lines l join stock_adjustments a on a.id = l.adjustment_id
         where a.book_id = @b and a.reason <> 'dau_ky' and l.value < 0 and a.adj_date between @d1 and @d2 group by 1, 2
      ) order by grp, month`, { b, d1, d2 });
  }
  return outRows(allN(`select x.*, sum(x.amount) over (partition by x.grp) as grp_amount from (
      select expense_group as grp, category as name, sum(amount) as amount, count(distinct expense_id) as count, max(alloc_months > 1) as has_alloc
        from v_expense_alloc where book_id = @b and alloc_date between @d1 and @d2 group by 1, 2
      union all
      select 'Hao hụt kho', 'Vỡ, lỗi, thất thoát, hàng trả lỗi', coalesce(-sum(l.value), 0), count(distinct a.id), 0
        from stock_adjustment_lines l join stock_adjustments a on a.id = l.adjustment_id
       where a.book_id = @b and a.reason not in ('dau_ky', 'noi_bo') and l.value < 0 and a.adj_date between @d1 and @d2 having count(*) > 0
      union all
      select 'Xuất dùng nội bộ', coalesce(a.purpose, 'Khác'), -sum(l.value), count(distinct a.id), 0
        from stock_adjustment_lines l join stock_adjustments a on a.id = l.adjustment_id
       where a.book_id = @b and a.reason = 'noi_bo' and l.value < 0 and a.adj_date between @d1 and @d2 group by 2
    ) x order by grp_amount desc, grp, amount desc`, { b, d1, d2 }));
}

// ---------- TRANG TỔNG QUAN ĐIỀU HÀNH ----------
export function rpt_dashboard(p) {
  const { b, d1, d2 } = period(p);
  requirePerm(b, 'xem_bao_cao');
  const days = Math.round((Date.parse(d2) - Date.parse(d1)) / 86400e3) + 1;
  const prevEnd = addDays(d1, -1); const prevStart = addDays(prevEnd, -(days - 1));
  const cur = calcPl(b, d1, d2); const prev = calcPl(b, prevStart, prevEnd);
  const cost = can(b, 'xem_gia_von');
  const o = { b, d1, d2, soon: addDays(today(), 3), stale: addDays(today(), -3) };
  const target = rnd((Number(bookSettings(b).monthly_target) || 0) * days / 30);
  const margin = cur.revenue_net > 0 ? (cur.revenue_net - cur.cogs) / cur.revenue_net : 0;
  const daily = allN(`with r as (
      select d.delivery_date as day, x.revenue as v from delivery_lines x join deliveries d on d.id = x.delivery_id where d.book_id = @b and d.delivery_date between @d1 and @d2
      union all select delivery_date, shipping_fee from deliveries where book_id = @b and delivery_date between @d1 and @d2
      union all select r.return_date, -(x.revenue + x.fee) from sales_return_lines x join sales_returns r on r.id = x.return_id where r.book_id = @b and r.return_date between @d1 and @d2)
    select day, sum(v) as revenue from r group by day order by day`, o);
  const cash = allN(`select pay_date as day, coalesce(sum(amount - fee) filter (where direction = 'thu'), 0) as cash_in, coalesce(sum(amount) filter (where direction = 'chi'), 0) as cash_out
    from payments where book_id = @b and voided = 0 and pay_date between @d1 and @d2 group by pay_date order by pay_date`, o);
  const funnel = oneN(`select
      (select count(*) from customers where book_id = @b and code <> 'KL' and vn_date(created_at) between @d1 and @d2) as moi,
      (select count(*) from customers c where c.book_id = @b and c.code <> 'KL' and c.stage = 'tu_van' and vn_date(c.created_at) <= @d2) as tu_van,
      (select count(distinct customer_name) from quotes where book_id = @b and status <> 'huy' and quote_date between @d1 and @d2) as bao_gia,
      (select coalesce(sum(total), 0) from quotes where book_id = @b and status <> 'huy' and quote_date between @d1 and @d2) as bao_gia_value,
      (select count(distinct customer_id) from v_sales_orders where book_id = @b and status = 'xac_nhan' and paid_net > 0 and order_date between @d1 and @d2) as coc,
      (select coalesce(sum(order_total), 0) from v_sales_orders where book_id = @b and status = 'xac_nhan' and paid_net > 0 and order_date between @d1 and @d2) as coc_value,
      (select count(distinct customer_id) from v_sales_orders where book_id = @b and status = 'xac_nhan' and order_date between @d1 and @d2) as chot,
      (select coalesce(sum(order_total), 0) from v_sales_orders where book_id = @b and status = 'xac_nhan' and order_date between @d1 and @d2) as chot_value`, o);
  const top_products = allN(`select p.id, p.name, p.image_url, sum(x.revenue) as revenue, sum(x.qty) as qty from delivery_lines x join deliveries d on d.id = x.delivery_id
    join products p on p.id = x.product_id where d.book_id = @b and d.delivery_date between @d1 and @d2 group by p.id order by revenue desc limit 5`, o);
  const top_customers = allN(`select c.id, c.name, sum(x.revenue) as revenue from delivery_lines x join deliveries d on d.id = x.delivery_id join sales_orders so on so.id = d.order_id
    join customers c on c.id = so.customer_id where d.book_id = @b and d.delivery_date between @d1 and @d2 and c.code <> 'KL' group by c.id order by revenue desc limit 5`, o);
  const costs = cost ? [{ label: 'Giá vốn hàng bán', amount: cur.cogs },
    ...allN(`select expense_group as label, sum(amount) as amount from v_expense_alloc where book_id = @b and alloc_date between @d1 and @d2 group by expense_group order by amount desc`, o)] : [];
  const todo = oneN(`select
      (select count(*) from quotes where book_id = @b and status = 'da_gui' and quote_date <= @stale) as quotes_followup,
      (select count(*) from v_customers where book_id = @b and overdue > 0) as overdue_customers,
      (select coalesce(sum(overdue), 0) from v_customers where book_id = @b) as overdue_amount,
      (select count(*) from v_sales_orders where book_id = @b and status = 'xac_nhan' and remaining_qty > 0 and due_date is not null and due_date <= @soon) as orders_due,
      (select count(*) from v_contracts where book_id = @b and advance_short > 0 and order_status = 'xac_nhan') as contracts_short`, o);
  const ops = oneN(`select
      (select count(*) from v_products where book_id = @b and active and not is_kit and on_hand > 0) as stock_items,
      (select count(*) from v_sales_orders where book_id = @b and status = 'xac_nhan' and remaining_qty > 0) as open_orders,
      (select coalesce(sum(order_total - delivered_value), 0) from v_sales_orders where book_id = @b and status = 'xac_nhan' and remaining_qty > 0) as open_value,
      (select coalesce(sum(receivable), 0) from v_customers where book_id = @b) as receivable,
      (select count(*) from v_customers where book_id = @b and receivable > 0) as receivable_count,
      (select coalesce(sum(payable), 0) from v_suppliers where book_id = @b) as payable,
      (select count(*) from v_suppliers where book_id = @b and payable > 0) as payable_count,
      (select coalesce(sum(unpaid), 0) from v_drivers where book_id = @b) as driver_payable`, o);
  const growth = (k) => (prev[k] > 0 ? rnd((cur[k] - prev[k]) / prev[k], 4) : null);
  return mask(b, { ...cur, from: d1, to: d2, target, break_even: margin > 0 ? rnd((cur.expenses + cur.stock_loss - cur.stock_gain - cur.return_fees) / margin) : null,
    growth_revenue: growth('revenue'), growth_profit: cost ? growth('profit') : null, growth_cash: growth('cash_in'),
    daily, cash, funnel, top_products, top_customers, costs, todo, ops,
    stock_value: cost ? oneN(`select coalesce(sum(stock_value), 0) as v from products where book_id = @b`, o).v : null, can_cost: cost });
}

// ---------- ĐƠN ĐẶT XƯỞNG: mỗi khách một khối, mỗi ngày giao một cột, còn phải sản xuất và ngày trả dự kiến ----------
export function rpt_factory(p) {
  const b = p.book_id;
  requirePerm(b, null);
  const o = { b, d1: asDate(p.from) || '0000-01-01', d2: asDate(p.to) || '9999-12-31' };
  const lines = allN(`select l.id, l.order_id, so.code as order_code, so.customer_id, c.name as customer_name, so.due_date, so.order_date, p.name as product_name, p.unit,
      l.qty, l.cancelled_qty, l.delivered_qty, max(l.qty - l.cancelled_qty - l.delivered_qty, 0) as remaining
    from sales_order_lines l join sales_orders so on so.id = l.order_id join products p on p.id = l.product_id left join customers c on c.id = so.customer_id
    where l.book_id = @b and so.status = 'xac_nhan' and so.kind = 'dat_hang' and so.order_date <= @d2
      and (max(l.qty - l.cancelled_qty - l.delivered_qty, 0) > 0
        or exists (select 1 from deliveries d where d.order_id = so.id and d.delivery_date between @d1 and @d2))
    order by c.name, so.code, l.line_no`, o);
  const moves = allN(`select x.order_line_id, d.delivery_date as day, sum(x.qty) as qty from delivery_lines x join deliveries d on d.id = x.delivery_id
    where x.book_id = @b and d.delivery_date between @d1 and @d2 group by x.order_line_id, d.delivery_date`, o);
  const days = [...new Set(moves.map((m) => m.day))].sort();
  const byLine = new Map();
  for (const m of moves) byLine.set(m.order_line_id, { ...(byLine.get(m.order_line_id) || {}), [m.day]: m.qty });
  return { days, lines: lines.map((l) => ({ ...l, stopped: l.cancelled_qty > 0 && l.remaining === 0, moves: byLine.get(l.id) || {} })) };
}

// ---------- NHẬP HÀNG THEO NHÀ CUNG CẤP (mặc định xưởng): từng dòng hàng đã nhận trong năm, kèm khách của đơn bán liên quan ----------
// Số lượng, đơn giá theo đơn vị đã chọn trên đơn nhập; đơn giá là giá đã trừ giảm giá. Lần nhận đã hủy không tính.
export function rpt_supplier_buys(p) {
  const b = p.book_id;
  requirePerm(b, 'xem_nhap_hang');
  const year = Number(p.year) || Number(today().slice(0, 4));
  const o = { b, d1: `${year}-01-01`, d2: `${year}-12-31` };
  const suppliers = allN(`select s.id, s.code, s.name, count(distinct g.id) as receipts from suppliers s
      left join purchase_orders po on po.supplier_id = s.id
      left join goods_receipts g on g.po_id = po.id and g.cancelled_at is null and g.receipt_date between @d1 and @d2
    where s.book_id = @b and (s.active or g.id is not null) group by s.id order by s.name`, o);
  const sid = suppliers.find((s) => s.id === p.supplier_id)?.id
    || suppliers.find((s) => /xưởng/i.test(s.name))?.id || suppliers.find((s) => s.receipts > 0)?.id || suppliers[0]?.id || null;
  // Khách: tên ghi tay trên dòng (nếu có) → đơn bán của dòng → đơn bán của phiếu → hóa đơn nguồn → hóa đơn xưởng giao thẳng
  // Ngày ghi nhận: phiếu gắn với một lần giao hàng cho khách (xưởng giao thẳng / lập theo hóa đơn) lấy ngày giao hàng, còn lại lấy ngày nhập
  const lines = sid ? allN(`select x.id, l.id as po_line_id, g.id as receipt_id, g.code as receipt_code, g.extra_costs, g.fund_note, g.pay_status, g.ship_carrier, g.ship_paid, po.id as po_id, po.code as po_code,
      coalesce(gd.id, dl.id, case when so3.kind = 'ban_san' then 'o:' || so3.id end) as delivery_key, coalesce(gd.code, dl.code) as delivery_code,
      coalesce(gd.delivery_date, dl.delivery_date, case when so3.kind = 'ban_san' then coalesce((select min(d3.delivery_date) from deliveries d3 where d3.order_id = so3.id), so3.order_date) end,
        g.receipt_date) as day,
      coalesce(so1.id, so2.id, so3.id, so4.id, so5.id) as order_id, l.customer_note,
      coalesce(nullif(trim(l.customer_note), ''), c1.name, c2.name, c3.name, c4.name, c5.name) as customer_name,
      p.name as product_name, coalesce(nullif(l.unit_name, ''), p.unit) as unit, coalesce(nullif(l.unit_conv, 0), 1) as conv, x.qty as base_qty, x.unit_cost
    from goods_receipt_lines x join goods_receipts g on g.id = x.receipt_id join purchase_orders po on po.id = g.po_id
      join purchase_order_lines l on l.id = x.po_line_id join products p on p.id = x.product_id
      left join sales_order_lines sl on sl.id = l.sales_order_line_id left join sales_orders so1 on so1.id = sl.order_id left join customers c1 on c1.id = so1.customer_id
      left join sales_orders so2 on so2.id = po.sales_order_id left join customers c2 on c2.id = so2.customer_id
      left join sales_orders so3 on so3.id = po.src_order_id left join customers c3 on c3.id = so3.customer_id
      left join deliveries dl on dl.id = po.src_delivery_id left join sales_orders so4 on so4.id = dl.order_id left join customers c4 on c4.id = so4.customer_id
      left join deliveries gd on gd.id = g.delivery_id left join sales_orders so5 on so5.id = gd.order_id left join customers c5 on c5.id = so5.customer_id
    where g.book_id = @b and po.supplier_id = @sid and g.cancelled_at is null
    order by g.receipt_date, g.code, l.line_no`, { ...o, sid }) : [];
  // Các phiếu nhập của cùng một lần giao gộp thành một nhóm (receipt_id = khóa nhóm); cùng mặt hàng + ĐVT + khách cộng thành một dòng
  // Trong cùng một phiếu, mỗi dòng giữ riêng như phiếu chi tiết (trùng mặt hàng khác giá vẫn 2 dòng): đánh số lần xuất hiện của mặt hàng trong phiếu
  const rows = new Map();
  const nth = new Map();
  for (const l of lines) {
    if (l.day < o.d1 || l.day > o.d2) continue;
    const grp = l.delivery_key ? `d:${l.delivery_key}` : `r:${l.receipt_id}`;
    const base = `${grp}|${l.product_name}|${l.unit}|${l.customer_name ?? ''}`;
    const seen = nth.get(`${l.receipt_id}|${base}`) || [];
    if (!seen.includes(l.po_line_id)) seen.push(l.po_line_id);
    nth.set(`${l.receipt_id}|${base}`, seen);
    const k = `${base}|${seen.indexOf(l.po_line_id)}`;
    const r = rows.get(k) || { id: k, receipt_id: grp, codes: [], po_line_ids: [], po_id: l.po_id, delivery_code: l.delivery_code, day: l.day,
      order_id: l.order_id, customer_name: l.customer_name, product_name: l.product_name, unit: l.unit, qty: 0, amount: 0 };
    r.qty += l.base_qty / l.conv; r.amount += l.base_qty * l.unit_cost;
    if (!r.codes.includes(l.receipt_code)) r.codes.push(l.receipt_code);
    if (!r.po_line_ids.includes(l.po_line_id)) r.po_line_ids.push(l.po_line_id);
    rows.set(k, r);
  }
  const out = [...rows.values()].map(({ codes, ...r }) => ({ ...r, receipt_code: codes.join(', '), qty: rnd(r.qty, 4), amount: rnd(r.amount), price: r.qty ? rnd(r.amount / r.qty, 2) : 0 }));
  out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  // Mỗi lần nhập / lần giao (như bảng tính): vận chuyển = chi phí nhập hàng trên phiếu + chuyến xe của lần giao (không có chuyến thì phí vận chuyển trên hóa đơn);
  // tiền về đâu = các quỹ / tài khoản đã nhận tiền khách cho đơn bán đó
  const groups = {};
  const seenRc = new Set();
  for (const l of lines) {
    if (l.day < o.d1 || l.day > o.d2) continue;
    const grp = l.delivery_key ? `d:${l.delivery_key}` : `r:${l.receipt_id}`;
    const gr = groups[grp] || (groups[grp] = { ship: 0, funds: [], picked: null, pay_status: null, receipt_ids: [], delivery_key: l.delivery_key, order_id: l.order_id });
    if (!gr.order_id) gr.order_id = l.order_id;
    if (!seenRc.has(l.receipt_id)) {
      seenRc.add(l.receipt_id);
      gr.receipt_ids.push(l.receipt_id);
      if (!gr.pay_status && l.pay_status) gr.pay_status = l.pay_status;
      if (!gr.carrier && l.ship_carrier) gr.carrier = l.ship_carrier;
      if (!gr.ship_paid && l.ship_paid) gr.ship_paid = l.ship_paid;
      if (!gr.picked && l.fund_note) { try { const v = JSON.parse(l.fund_note); if (Array.isArray(v) && v.length) gr.picked = v; } catch (e) { /* bỏ qua */ } }
      let xs = l.extra_costs;
      if (typeof xs === 'string') { try { xs = JSON.parse(xs || '[]'); } catch (e) { xs = []; } }
      gr.ship += (Array.isArray(xs) ? xs : []).reduce((t, x) => t + (Number(x.amount) || 0), 0);
    }
  }
  for (const gr of Object.values(groups)) {
    const k = gr.delivery_key;
    if (k) {
      const dids = k.startsWith('o:') ? allN(`select id from deliveries where order_id = ?`, k.slice(2)).map((x) => x.id) : [k];
      const ids = JSON.stringify(dids);
      const trips = oneN(`select coalesce(sum(amount), 0) as v, count(*) as n from driver_trips where delivery_id in (select value from json_each(@ids))`, { ids });
      gr.ship += trips.n ? trips.v : oneN(`select coalesce(sum(shipping_fee), 0) as v from deliveries where id in (select value from json_each(@ids))`, { ids }).v;
      // Đơn vị vận chuyển / đã trả cước: lần giao cho khách thì lưu trên phiếu giao (dùng chung với Báo cáo tháng)
      const si = shipOfDeliveries(dids);
      Object.assign(gr, { delivery_ids: dids, carrier: si.carrier, carrier_auto: si.carrier_auto, ship_paid: si.ship_paid, ship_paid_auto: si.ship_paid_auto });
    }
    if (gr.order_id) {
      gr.funds = allN(`select f.name, sum(a.amount) as amount from payment_allocations a join payments p on p.id = a.payment_id join funds f on f.id = p.fund_id
        where a.doc_type = 'don_ban' and a.doc_id = @id and p.voided = 0 and p.direction = 'thu' group by f.id order by sum(a.amount) desc`, { id: gr.order_id }).map((x) => x.name);
    }
    gr.ship = rnd(gr.ship);
    delete gr.delivery_key; delete gr.order_id;
  }
  const fo = bookSettings(b).buy_fund_options;
  return { year, supplier_id: sid, suppliers, lines: out, groups, fund_options: Array.isArray(fo) ? fo : BUY_FUND_OPTIONS, carrier_options: shipCarrierOptions(b) };
}

// ---------- BÁO CÁO CUỐI NGÀY ----------
// Một ngày: lãi lỗ tóm tắt, các lần giao (bán), trả hàng, đơn mới, hàng bán theo mặt hàng, thu chi theo quỹ
export function rpt_end_of_day(p) {
  const b = p.book_id; const d = asDate(p.date) || today();
  requirePerm(b, 'xem_bao_cao');
  const cost = can(b, 'xem_gia_von');
  const o = { b, d };
  const pl = calcPl(b, d, d);
  const sales = allN(`select d.code, o.code as order_code, o.id as order_id, c.name as customer_name, o.staff,
      coalesce(sum(x.revenue), 0) + d.shipping_fee as revenue, coalesce(sum(x.cogs), 0) as cogs
    from deliveries d join sales_orders o on o.id = d.order_id left join customers c on c.id = o.customer_id
    left join delivery_lines x on x.delivery_id = d.id where d.book_id = @b and d.delivery_date = @d group by d.id order by d.code`, o);
  const returns = allN(`select r.code, o.code as order_code, o.id as order_id, c.name as customer_name, coalesce(sum(x.revenue + x.fee), 0) as revenue, coalesce(sum(x.fee), 0) as fee
    from sales_returns r join sales_orders o on o.id = r.order_id left join customers c on c.id = o.customer_id
    left join sales_return_lines x on x.return_id = r.id where r.book_id = @b and r.return_date = @d group by r.id order by r.code`, o);
  const products = allN(`select p.sku, p.name, p.unit, sum(q) as qty, sum(rev) as revenue from (
      select x.product_id, x.qty as q, x.revenue as rev from delivery_lines x join deliveries d on d.id = x.delivery_id where d.book_id = @b and d.delivery_date = @d
      union all
      select x.product_id, -x.qty, -(x.revenue + x.fee) from sales_return_lines x join sales_returns r on r.id = x.return_id where r.book_id = @b and r.return_date = @d
    ) t join products p on p.id = t.product_id group by p.id order by revenue desc`, o);
  const orders = allN(`select id, code, kind, customer_name, order_total, staff from v_sales_orders
    where book_id = @b and order_date = @d and status = 'xac_nhan' order by code`, o);
  const payments = allN(`select code, kind_label, direction, fund_name, party_name, cash_amount as amount, note from v_payments
    where book_id = @b and pay_date = @d and voided = 0 and direction <> 'chuyen' order by code`, o);
  const funds = {};
  for (const x of payments) {
    const f = funds[x.fund_name] || (funds[x.fund_name] = { fund: x.fund_name, cash_in: 0, cash_out: 0 });
    if (x.direction === 'thu') f.cash_in += x.amount; else f.cash_out += x.amount;
  }
  return {
    date: d,
    summary: { revenue: pl.revenue, returns: pl.revenue_returns, gross_profit: cost ? pl.gross_profit : null, cash_in: pl.cash_in, cash_out: pl.cash_out,
      deliveries: sales.length, return_count: returns.length, new_orders: orders.length, new_order_value: orders.reduce((s, x) => s + x.order_total, 0) },
    sales: sales.map((x) => ({ ...x, cogs: cost ? x.cogs : null })), returns, products, orders, payments, funds: Object.values(funds),
  };
}

// ---------- HÒA VỐN & KỊCH BẢN GIÁ BÁN ----------
// Số liệu thật của một tháng chia theo mô hình chi phí biến đổi / cố định (cách tính dùng chung cho báo cáo từng sổ và so sánh các thương hiệu)
const BE_GROUPS = { Marketing: 'ads', 'Chi phí bán hàng': 'other_var', 'Nhân sự': 'staff', 'Mặt bằng': 'rent', 'Điện, nước, internet': 'utilities', 'Công cụ dụng cụ': 'tools' };
export const DEFAULT_MULTIPLIERS = [2, 2.2, 2.5, 3];
function beInputs(b, d1, d2) {
  const pl = calcPl(b, d1, d2);
  const o = { b, d1, d2 };
  const parts = { ads: 0, other_var: 0, staff: 0, rent: 0, utilities: 0, tools: 0, other_fixed: 0 };
  for (const g of allN(`select expense_group as grp, sum(amount) as amount from v_expense_alloc where book_id = @b and alloc_date between @d1 and @d2 group by 1`, o)) {
    parts[BE_GROUPS[g.grp] || 'other_fixed'] += g.amount;
  }
  const orders = oneN(`select count(distinct order_id) as v from deliveries where book_id = @b and delivery_date between @d1 and @d2`, o).v;
  return { revenue: pl.revenue_net, orders, cogs: pl.cogs, damage: pl.stock_loss - pl.stock_gain, ...parts };
}
const monthOf = (p) => { const d1 = monthStart(asDate(p.month) || today()); return { d1, d2: addDays(addMonths(d1, 1), -1) }; };
const multipliers = (b) => { const m = bookSettings(b).price_multipliers; return Array.isArray(m) && m.length ? m : DEFAULT_MULTIPLIERS; };

// p = {book_id, month}
export function rpt_break_even(p) {
  const b = p.book_id;
  requirePerm(b, 'xem_bao_cao');
  needCost(b);
  const { d1, d2 } = monthOf(p);
  return { month: d1, from: d1, to: d2, ...beInputs(b, d1, d2), multipliers: multipliers(b) };
}

// So sánh các thương hiệu (sổ) người dùng được xem báo cáo và giá vốn — cùng loại sổ thật / sổ thử với sổ đang mở
export function rpt_brands(p) {
  requirePerm(p.book_id, 'xem_bao_cao');
  const { d1, d2 } = monthOf(p);
  const demo = one(`select is_demo from books where id = ?`, p.book_id)?.is_demo ?? 0;
  const books = all(`select id, name, short_name from books where is_demo = ? order by created_at, rowid`, demo)
    .filter((x) => can(x.id, 'xem_bao_cao') && can(x.id, 'xem_gia_von'));
  return { month: d1, from: d1, to: d2, brands: books.map((x) => ({ book_id: x.id, name: x.name, short_name: x.short_name, ...beInputs(x.id, d1, d2) })) };
}
