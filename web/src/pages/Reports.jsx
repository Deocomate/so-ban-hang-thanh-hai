import React, { useState } from 'react';
import { useApp, useRpcData, useQ } from '../lib/store.jsx';
import { money, qty as fq, pct, monthLabel, todayVN, monthStart, addMonths, monthEnd, dmy, match } from '../lib/format.js';
import { exportXlsx } from '../lib/excel.js';
import { cats as expCats } from '../lib/expenseCats.js';
import { Btn, usePageTab, ErrorBox, Note, Table, Pill, MonthInput, DateInput, Section, Search, Icon } from '../components/ui.jsx';
import { ReportOrderCtx, useNewestFirst, byTime, timeCols } from '../components/report-order.jsx';
import { PeriodPicker, usePeriod } from '../components/Period.jsx';
import { StockReport } from './Inventory.jsx';
import { FactoryReport } from './Tax.jsx';
import { StaffReport } from './Staff.jsx';
import { BreakEvenReport, BrandsReport } from './BreakEven.jsx';
import { PnlReport } from './PnlReport.jsx';
import { HoverCard } from '../components/HoverCard.jsx';
import { useProgressDebts } from '../lib/kh-debts.js';
import { DebtQuickPay, overdueDays, agingText } from './DebtQuickPay.jsx';
import { SalesMonthReport } from './SalesMonth.jsx';
import { PurchaseMonthReport } from './PurchaseMonth.jsx';

// Danh mục báo cáo theo nhóm như menu Báo cáo: Lãi lỗ & tài chính → Bán hàng → Mua hàng & kho
const REPORT_GROUPS = [
  { title: 'Lãi lỗ & tài chính', items: [{ v: 'pl', label: 'Lãi lỗ (P&L)' }, { v: 'exp', label: 'Chi phí', cost: true }, { v: 'debt', label: 'Công nợ' },
    { v: 'be', label: 'Hòa vốn & kịch bản giá', cost: true }, { v: 'brands', label: 'So sánh thương hiệu', cost: true }] },
  { title: 'Bán hàng', items: [{ v: 'thang', label: 'Báo cáo tháng', title: 'Báo cáo tháng – Bán hàng' }, { v: 'prod', label: 'Theo sản phẩm' }, { v: 'grp', label: 'Theo kênh / khách / nhóm' },
    { v: 'orders', label: 'Đặt hàng' }, { v: 'staff', label: 'Nhân viên' }] },
  { title: 'Mua hàng & kho', items: [{ v: 'mua-thang', label: 'Báo cáo tháng', title: 'Báo cáo tháng – Mua hàng' }, { v: 'factory', label: 'Đơn đặt xưởng' }, { v: 'stock', label: 'Nhập – xuất – tồn' }] },
];
const PINS_KEY = 'gomsu.report.pins';
const ORDER_KEY = 'gomsu.report.order';
const readLS = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* bỏ qua */ } };

export function ReportsPage(nav) {
  const { can } = useApp();
  const cost = can('xem_gia_von');
  const groups = REPORT_GROUPS.map((g) => ({ ...g, items: g.items.filter((x) => !x.cost || cost) }));
  const all = groups.flatMap((g) => g.items);
  const [tab, setTab] = usePageTab(nav, 'pl', all.map((x) => x.v));
  const [q, setQ] = useState('');
  const [pins, setPins] = useState(() => readLS(PINS_KEY, []));
  const [order, setOrder] = useState(() => readLS(ORDER_KEY, 'new'));
  const togglePin = (v) => setPins((p) => { const n = p.includes(v) ? p.filter((x) => x !== v) : [...p, v]; writeLS(PINS_KEY, n); return n; });
  const pickOrder = (o) => { setOrder(o); writeLS(ORDER_KEY, o); };
  const hit = (x) => !q || match(x.label, q);
  const pinned = pins.map((v) => all.find((x) => x.v === v)).filter((x) => x && hit(x));
  const shown = groups.map((g) => ({ ...g, items: g.items.filter(hit) })).filter((g) => g.items.length);
  const item = (x) => (
    <div key={x.v} className={`rp-item${tab === x.v ? ' on' : ''}`}>
      <button type="button" className="rp-go" aria-current={tab === x.v ? 'page' : undefined} onClick={() => setTab(x.v)}>{x.label}</button>
      <button type="button" className={`rp-pin${pins.includes(x.v) ? ' on' : ''}`} onClick={() => togglePin(x.v)}
        title={pins.includes(x.v) ? 'Bỏ ghim' : 'Ghim lên đầu'} aria-label={`${pins.includes(x.v) ? 'Bỏ ghim' : 'Ghim'} ${x.label}`}><Icon name="star" size={14} /></button>
    </div>
  );
  return (
    <ReportOrderCtx.Provider value={order === 'new'}>
    <div className="lp rp">
      <aside className="lp-side rp-side">
        <div className="lp-head"><h1 className="page-title">Báo cáo</h1></div>
        <Search value={q} onChange={setQ} placeholder="Tìm báo cáo…" />
        <div className="fbox"><div className="fbox-title"><Icon name="sort" size={14} /> Thứ tự thời gian</div>
          <div className="seg rp-order"><button className={order === 'new' ? 'on' : ''} onClick={() => pickOrder('new')}>Mới nhất trước</button><button className={order === 'old' ? 'on' : ''} onClick={() => pickOrder('old')}>Cũ nhất trước</button></div></div>
        <nav className="rp-nav" aria-label="Danh sách báo cáo">
          {pinned.length > 0 && <div className="rp-group"><div className="rp-gtitle">Đã ghim</div>{pinned.map(item)}</div>}
          {shown.map((g) => <div key={g.title} className="rp-group"><div className="rp-gtitle">{g.title}</div>{g.items.map(item)}</div>)}
          {shown.length === 0 && <div className="muted small">Không có báo cáo khớp “{q}”</div>}
        </nav>
      </aside>
      <div className="lp-main">
      <h2 className="rp-title">{all.find((x) => x.v === tab)?.title || all.find((x) => x.v === tab)?.label}</h2>
      {tab === 'thang' && <SalesMonthReport />}
      {tab === 'mua-thang' && <PurchaseMonthReport />}
      {tab === 'orders' && <OrdersReport />}
      {tab === 'staff' && <StaffReport />}
      {tab === 'pl' && <PnlReport onGo={setTab} />}
      {tab === 'factory' && <FactoryReport />}
      {tab === 'prod' && <ProductReport />}
      {tab === 'grp' && <GroupReport />}
      {tab === 'stock' && <StockReport />}
      {tab === 'debt' && <DebtReport />}
      {tab === 'exp' && <ExpenseReport />}
      {tab === 'be' && <BreakEvenReport />}
      {tab === 'brands' && <BrandsReport />}
      </div>
    </div>
    </ReportOrderCtx.Provider>
  );
}

// Cuối ngày (mở từ menu bán hàng tại quầy): tóm tắt một ngày bán hàng, hàng bán, đơn mới, thu chi theo quỹ
export function EndOfDayReport() {
  const { open, can } = useApp();
  const [d, setD] = useState(todayVN());
  const q = useRpcData('rpt_end_of_day', { date: d });
  const newest = useNewestFirst();
  const r = q.data && { ...q.data, sales: byTime(q.data.sales, 'code', newest), returns: byTime(q.data.returns, 'code', newest), payments: byTime(q.data.payments, 'code', newest) };
  const s = r?.summary; const cost = can('xem_gia_von');
  return (
    <div className="stack">
      <div className="row gap"><span className="small">Ngày</span><DateInput value={d} onChange={(v) => v && setD(v)} max={todayVN()} /><span className="grow" />
        <Btn icon="dl" disabled={!r} onClick={() => exportXlsx(`cuoi-ngay-${d}.xlsx`, [
          { name: 'Bán hàng', rows: r.sales, columns: [{ key: 'code', label: 'Lần giao' }, { key: 'order_code', label: 'Đơn' }, { key: 'customer_name', label: 'Khách' }, { key: 'staff', label: 'Người bán' }, { key: 'revenue', label: 'Doanh thu' }] },
          { name: 'Hàng hóa', rows: r.products, columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Tên' }, { key: 'qty', label: 'SL thuần' }, { key: 'revenue', label: 'Doanh thu' }] },
          { name: 'Thu chi', rows: r.payments, columns: [{ key: 'code', label: 'Phiếu' }, { key: 'kind_label', label: 'Loại' }, { key: 'fund_name', label: 'Quỹ' }, { key: 'party_name', label: 'Đối tượng' }, { key: 'amount', label: 'Số tiền' }] }])}>Xuất Excel</Btn></div>
      <ErrorBox error={q.error} />
      {s && <div className="kpis kpis-4">
        <div className="kpi"><span className="kpi-label">Doanh thu</span><span className="kpi-value">{money(s.revenue)}</span><span className="kpi-sub">{s.deliveries} lần giao · trả hàng {money(s.returns)}</span></div>
        {cost && <div className="kpi"><span className="kpi-label">Lợi nhuận gộp</span><span className="kpi-value">{money(s.gross_profit)}</span></div>}
        <div className="kpi"><span className="kpi-label">Đơn mới xác nhận</span><span className="kpi-value">{s.new_orders}</span><span className="kpi-sub">{money(s.new_order_value)} đ</span></div>
        <div className="kpi"><span className="kpi-label">Tiền thu / chi</span><span className="kpi-value">{money(s.cash_in)}</span><span className="kpi-sub">chi {money(s.cash_out)}</span></div>
      </div>}
      {r && <>
        <Section title="Bán hàng"><Table dense rows={r.sales} empty="Không có lần giao nào" onRow={(x) => open('order', { id: x.order_id })} columns={[
          { key: 'c', label: 'Lần giao', render: (x) => <><b>{x.code}</b><div className="cell-sub">{x.order_code}</div></> },
          { key: 'k', label: 'Khách hàng', render: (x) => <>{x.customer_name}{x.staff && <div className="cell-sub">{x.staff}</div>}</> },
          { key: 'r', label: 'Doanh thu', align: 'right', render: (x) => money(x.revenue) },
          ...(cost ? [{ key: 'g', label: 'Giá vốn', align: 'right', render: (x) => money(x.cogs) }] : []),
        ]} /></Section>
        {r.returns.length > 0 && <Section title="Trả hàng"><Table dense rows={r.returns} onRow={(x) => open('order', { id: x.order_id })} columns={[
          { key: 'c', label: 'Phiếu', render: (x) => <><b>{x.code}</b><div className="cell-sub">{x.order_code}</div></> },
          { key: 'k', label: 'Khách hàng', render: (x) => x.customer_name }, { key: 'r', label: 'Giá trị', align: 'right', render: (x) => money(x.revenue) }]} /></Section>}
        <Section title="Hàng hóa"><Table dense rows={r.products} empty="Không bán hàng nào" rowKey="sku" columns={[
          { key: 'n', label: 'Hàng hóa', render: (x) => <><b>{x.sku}</b> · {x.name}</> },
          { key: 'q', label: 'Số lượng', align: 'right', render: (x) => `${fq(x.qty)} ${x.unit || ''}` },
          { key: 'r', label: 'Doanh thu', align: 'right', render: (x) => money(x.revenue) }]} /></Section>
        <Section title="Thu chi theo quỹ"><Table dense rows={r.funds} empty="Không có phiếu thu chi" rowKey="fund" columns={[
          { key: 'f', label: 'Quỹ', render: (x) => <b>{x.fund}</b> }, { key: 'i', label: 'Thu', align: 'right', render: (x) => money(x.cash_in) },
          { key: 'o', label: 'Chi', align: 'right', render: (x) => money(x.cash_out) }, { key: 'n', label: 'Chênh lệch', align: 'right', render: (x) => money(x.cash_in - x.cash_out) }]} /></Section>
      </>}
    </div>
  );
}

// Đặt hàng: đơn đặt trong kỳ theo tình trạng giao và thanh toán
function OrdersReport() {
  const { open } = useApp();
  const [period, setPeriod] = usePeriod('month');
  const q = useQ('sales_orders', [['kind', 'eq', 'dat_hang'], ['status', 'neq', 'huy'], ['order_date', 'gte', period.from], ['order_date', 'lte', period.to]], 'order_date desc', 5000);
  const newest = useNewestFirst();
  const rows = byTime(q.data, ['order_date', 'code'], newest);
  const sum = (k, f = () => true) => rows.filter(f).reduce((s, o) => s + (o[k] || 0), 0);
  const waiting = (o) => o.status === 'xac_nhan' && o.remaining_qty > 0;
  return (
    <div className="stack">
      <div className="row gap"><PeriodPicker value={period} onChange={setPeriod} /><span className="grow" />
        <Btn icon="dl" disabled={!q.data} onClick={() => exportXlsx('bao-cao-dat-hang.xlsx', [{ name: 'Đặt hàng', rows, columns: [{ key: 'code', label: 'Mã' }, { key: 'order_date', label: 'Ngày', type: 'date' },
          { key: 'due_date', label: 'Hẹn giao', type: 'date' }, { key: 'customer_name', label: 'Khách' }, { key: 'order_total', label: 'Giá trị' }, { key: 'delivered_value', label: 'Đã giao' },
          { key: 'paid_net', label: 'Đã thu' }, { key: 'delivery_status', label: 'Giao hàng' }, { key: 'payment_status', label: 'Thanh toán' }] }])}>Xuất Excel</Btn></div>
      <ErrorBox error={q.error} />
      {q.data && <div className="kpis kpis-4">
        <div className="kpi"><span className="kpi-label">Đơn đặt</span><span className="kpi-value">{rows.length}</span><span className="kpi-sub">{money(sum('order_total'))} đ</span></div>
        <div className="kpi"><span className="kpi-label">Chờ giao</span><span className="kpi-value">{rows.filter(waiting).length}</span><span className="kpi-sub">{money(sum('order_total', waiting) - sum('delivered_value', waiting))} đ còn lại</span></div>
        <div className="kpi"><span className="kpi-label">Trễ hẹn</span><span className={`kpi-value ${rows.some((o) => o.is_late) ? 'bad' : ''}`}>{rows.filter((o) => o.is_late).length}</span></div>
        <div className="kpi"><span className="kpi-label">Đã thu (cọc + thanh toán)</span><span className="kpi-value">{money(sum('paid_net'))}</span></div>
      </div>}
      <Table rows={q.data ? rows : null} empty="Không có đơn đặt hàng trong kỳ" onRow={(o) => open('order', { id: o.id })} columns={[
        { key: 'c', label: 'Đơn', render: (o) => <><b>{o.code}</b><div className="cell-sub">{dmy(o.order_date)}{o.due_date ? ` · hẹn ${dmy(o.due_date)}` : ''}</div></> },
        { key: 'k', label: 'Khách hàng', render: (o) => o.customer_name },
        { key: 't', label: 'Giá trị', align: 'right', render: (o) => money(o.order_total) },
        { key: 'd', label: 'Đã giao', align: 'right', render: (o) => money(o.delivered_value) },
        { key: 'p', label: 'Đã thu', align: 'right', render: (o) => money(o.paid_net) },
        { key: 's', label: 'Tình trạng', render: (o) => <>{o.is_late ? <Pill tone="bad">Trễ hẹn</Pill> : waiting(o) ? <Pill tone="warn">Chờ giao</Pill> : o.status === 'nhap' ? <Pill tone="neutral">Nháp</Pill> : <Pill tone="good">Đã giao đủ</Pill>}</> },
      ]} />
    </div>
  );
}

function ProductReport() {
  const { can, open } = useApp();
  const [period, setPeriod] = usePeriod('month');
  const r = useRpcData('rpt_products', { from: period.from, to: period.to });
  const cost = can('xem_gia_von');
  const rows = r.data || [];
  const sum = (k) => rows.reduce((s, x) => s + Number(x[k] || 0), 0);
  return (
    <div className="stack">
      <div className="row gap"><PeriodPicker value={period} onChange={setPeriod} /><span className="grow" />
        <Btn icon="dl" onClick={() => exportXlsx(`ban-theo-san-pham_${period.from}_${period.to}.xlsx`, [{ name: 'Theo sản phẩm', rows, columns: [
          { key: 'sku', label: 'SKU' }, { key: 'name', label: 'Tên' }, { key: 'category', label: 'Chủng loại' }, { key: 'qty', label: 'SL bán thuần' }, { key: 'orders', label: 'Số đơn' },
          { key: 'revenue', label: 'Doanh thu' }, ...(cost ? [{ key: 'cogs', label: 'Giá vốn' }, { key: 'profit', label: 'Lãi gộp (sau thuế GTGT)' }] : [])] }])}>Xuất Excel</Btn></div>
      <ErrorBox error={r.error} />
      <Table dense rows={r.data} onRow={(x) => open('stockcard', { product_id: x.id })} empty="Chưa bán được hàng trong kỳ"
        foot={{ q: fq(sum('qty')), r: money(sum('revenue')), ...(cost ? { c: money(sum('cogs')), p: money(sum('profit')) } : {}) }} columns={[
          { key: 'n', label: 'Sản phẩm', render: (x) => <><b>{x.sku}</b> · {x.name} {x.is_kit && <Pill tone="accent">Bộ</Pill>}<div className="cell-sub">{x.category}</div></> },
          { key: 'q', label: 'SL bán', align: 'right', render: (x) => fq(x.qty) },
          { key: 'o', label: 'Số đơn', align: 'right', render: (x) => x.orders },
          { key: 'r', label: 'Doanh thu', align: 'right', render: (x) => money(x.revenue) },
          ...(cost ? [{ key: 'c', label: 'Giá vốn', align: 'right', render: (x) => money(x.cogs) },
            { key: 'p', label: 'Lãi gộp', align: 'right', render: (x) => <span className={x.profit < 0 ? 'bad' : ''}>{money(x.profit)}</span> },
            { key: 'm', label: 'Biên', align: 'right', render: (x) => (x.revenue ? pct(x.profit / x.revenue) : '—') }] : []),
        ]} />
    </div>
  );
}

function GroupReport() {
  const { can } = useApp();
  const [period, setPeriod] = usePeriod('month');
  const [by, setBy] = useState('channel');
  const r = useRpcData('rpt_groups', { from: period.from, to: period.to, by });
  const cost = can('xem_gia_von');
  const rows = r.data || [];
  const total = rows.reduce((s, x) => s + Number(x.revenue || 0), 0);
  const LBL = { channel: 'Kênh bán', customer: 'Khách hàng', category: 'Chủng loại', staff: 'Nhân viên' };
  return (
    <div className="stack">
      <div className="row gap"><PeriodPicker value={period} onChange={setPeriod} />
        <div className="seg">{Object.entries(LBL).map(([k, v]) => <button key={k} className={by === k ? 'on' : ''} onClick={() => setBy(k)}>{v}</button>)}</div>
        <span className="grow" />
        <Btn icon="dl" onClick={() => exportXlsx(`doanh-thu-theo-${by}_${period.from}_${period.to}.xlsx`, [{ name: LBL[by], rows, columns: [
          { key: 'name', label: LBL[by] }, { key: 'orders', label: 'Số đơn' }, { key: 'revenue', label: 'Doanh thu' }, ...(cost ? [{ key: 'cogs', label: 'Giá vốn' }, { key: 'profit', label: 'Lãi gộp' }] : [])] }])}>Xuất Excel</Btn></div>
      <ErrorBox error={r.error} />
      <Table dense rowKey="name" rows={r.data} empty="Chưa có doanh thu trong kỳ" foot={{ r: money(total) }} columns={[
        { key: 'n', label: LBL[by], render: (x) => <b>{x.name}</b> },
        { key: 'o', label: 'Số đơn', align: 'right', render: (x) => x.orders },
        { key: 'r', label: 'Doanh thu', align: 'right', render: (x) => money(x.revenue) },
        { key: 's', label: 'Tỷ trọng', render: (x) => <div className="share"><i style={{ width: `${total ? Math.max(0, (x.revenue / total) * 100) : 0}%` }} /><span>{total ? pct(x.revenue / total) : '—'}</span></div> },
        ...(cost ? [{ key: 'c', label: 'Giá vốn', align: 'right', render: (x) => money(x.cogs) }, { key: 'p', label: 'Lãi gộp', align: 'right', render: (x) => money(x.profit) }] : []),
      ]} />
      {by === 'channel' && <div className="muted small">Doanh thu kênh TikTok là giá bán cho khách; phí sàn được ghi riêng vào chi phí “Phí sàn TMĐT”.</div>}
    </div>
  );
}

function DebtReport() {
  const { open, can } = useApp();
  const [type, setType] = useState('kh');
  const isKh = type === 'kh';
  // Khách hàng: tiền khách đã trả mà chưa gắn hóa đơn (tiền cọc / trả theo đơn, phiếu thu chung) trừ vào hóa đơn cũ nhất trước (v_kh_debts)
  const q = useQ(isKh ? 'kh_debts' : 'open_docs', [['party_type', 'eq', type]], 'doc_date desc', isKh ? 10000 : 2000);
  const parties = useQ(isKh ? 'customers' : 'suppliers', [], 'name', 5000);
  // Đơn thanh toán theo tiến độ: tính như bảng đối chiếu công nợ (mỗi chuyến đến hạn theo tỷ lệ, tiền cọc giữ lại đến cuối đơn)
  const pg = useProgressDebts(isKh);
  const khRows = (q.data || []).filter((d) => !pg.orderIds.has(d.doc_type === 'don_ban' ? d.doc_id : d.order_id)).concat(pg.rows);
  const names = Object.fromEntries((parties.data || []).map((c) => [c.id, c.name]));
  // Chỉ phần ĐÃ giao/nhận mà chưa trả mới là nợ (phần chưa giao không phải nợ)
  // Xếp theo ngày chứng từ (mới nhất trước theo lựa chọn ở cột trái)
  const newest = useNewestFirst();
  const rows = byTime((isKh ? khRows : q.data || []).map((d) => (isKh ? { ...d, paid_net: d.paid_all, remaining_due: d.debt_left } : d))
    .filter((d) => d.remaining_due > 0.5 && d.status !== 'huy').map((d) => ({ ...d, party_name: names[d.party_id] || '' })), ['doc_date', 'code'], newest);
  const sum = (k) => rows.reduce((s, x) => s + Number(x[k] || 0), 0);
  const t = todayVN();
  const bucket = (d) => { if (!d.due_date || d.due_date >= t) return 'Chưa đến hạn'; const n = Math.round((new Date(t) - new Date(d.due_date)) / 864e5); return n <= 30 ? 'Quá hạn 1–30 ngày' : n <= 60 ? 'Quá hạn 31–60 ngày' : 'Quá hạn trên 60 ngày'; };
  // Người có quyền thu chi: rê chuột vào ô Còn nợ / Tuổi nợ để thu (trả) nhanh ngay trên dòng
  const quick = (d, trigger) => (can('thu_chi')
    ? <HoverCard label={`${isKh ? 'Thu nợ' : 'Trả nợ'} ${d.code}`} trigger={trigger} width={360}>{({ close }) => <DebtQuickPay doc={d} isKh={isKh} close={close} />}</HoverCard>
    : trigger);
  const buckets = ['Chưa đến hạn', 'Quá hạn 1–30 ngày', 'Quá hạn 31–60 ngày', 'Quá hạn trên 60 ngày'].map((b) => ({ b, v: rows.filter((d) => bucket(d) === b).reduce((s, d) => s + d.remaining_due, 0) }));
  // Gộp theo tên: bấm tên khách / nhà cung cấp thì xổ ra các chứng từ còn nợ ngay dưới dòng,
  // rê chuột vào ô Còn nợ / Tuổi nợ của từng chứng từ để thu (trả) nhanh
  const groups = Object.values(rows.reduce((m, d) => {
    const g = (m[d.party_id] ||= { party_id: d.party_id, party_name: d.party_name, docs: 0, list: [], due_now: 0, paid_net: 0, remaining_due: 0, overdue: 0, max_days: 0, due_date: null });
    g.docs++; g.list.push(d); g.due_now += Number(d.due_now || 0); g.paid_net += Number(d.paid_net || 0); g.remaining_due += Number(d.remaining_due || 0);
    const n = overdueDays(d, t) || 0; if (n > 0) g.overdue += Number(d.remaining_due || 0); if (n > g.max_days) g.max_days = n;
    if (d.due_date && (!g.due_date || d.due_date < g.due_date)) g.due_date = d.due_date;
    return m;
  }, {})).sort((a, b) => b.remaining_due - a.remaining_due);
  return (
    <div className="stack">
      <div className="row gap">
        <div className="seg"><button className={isKh ? 'on' : ''} onClick={() => setType('kh')}>Khách hàng nợ mình</button><button className={!isKh ? 'on' : ''} onClick={() => setType('ncc')}>Mình nợ nhà cung cấp</button></div>
        <span className="grow" />
        <Btn icon="dl" onClick={() => exportXlsx(`chi-tiet-cong-no-${type}.xlsx`, [{ name: 'Công nợ', rows, columns: [
          { key: 'party_name', label: isKh ? 'Khách hàng' : 'Nhà cung cấp' }, { key: 'code', label: 'Chứng từ' }, { key: 'doc_date', label: 'Ngày' }, { key: 'due_now', label: 'Giá trị đã giao/nhận' },
          { key: 'paid_net', label: 'Đã trả' }, { key: 'remaining_due', label: 'Còn nợ' }, { key: 'due_date', label: 'Hạn trả' }, { key: 'b', label: 'Tuổi nợ', get: bucket }] }])}>Xuất Excel</Btn>
      </div>
      <div className="kpis">{buckets.map((x, i) => <div key={x.b} className={`kpi ${i > 0 && x.v > 0 ? 'alertk' : ''}`}><span className="kpi-label">{x.b}</span><span className="kpi-value">{money(x.v)}</span></div>)}</div>
      <ErrorBox error={q.error || (isKh && pg.error)} />
      {isKh && pg.rows.length > 0 && <div className="muted small">Đơn thanh toán theo tiến độ giao hàng tính như bảng đối chiếu công nợ của đơn: mỗi chuyến chỉ tính phần đến hạn theo tỷ lệ, tiền cọc giữ lại đến cuối đơn (chỉ trừ phần đã cấn trừ).</div>}
      <Table key={type} dense rows={q.data && (!isKh || pg.ready) ? groups : null} rowKey="party_id" empty="Không còn công nợ" foot={{ r: money(sum('remaining_due')) }}
        rowClass={(g) => (g.max_days > 0 ? 'row-late' : '')} expand={(g) => <DebtDocList g={g} t={t} quick={quick} bucket={bucket} isKh={isKh} />} columns={[
          { key: 'p', label: isKh ? 'Khách hàng' : 'Nhà cung cấp', render: (g) => <a href="#" onClick={(e) => e.preventDefault()}><b>{g.party_name}</b></a> },
          { key: 'n', label: isKh ? 'Số hóa đơn nợ' : 'Số chứng từ', align: 'right', render: (g) => g.docs },
          { key: 't', label: isKh ? 'Đã giao' : 'Đã nhận', align: 'right', render: (g) => money(g.due_now) },
          { key: 'pd', label: 'Đã trả', align: 'right', render: (g) => money(g.paid_net) },
          { key: 'r', label: 'Còn nợ', align: 'right', render: (g) => <b>{money(g.remaining_due)}</b> },
          { key: 'o', label: 'Trong đó quá hạn', align: 'right', render: (g) => (g.overdue > 0 ? <span className="bad">{money(g.overdue)}</span> : '—') },
          { key: 'a', label: 'Tuổi nợ', render: (g) => <Pill tone={!(g.max_days > 0) ? 'neutral' : g.max_days > 30 ? 'bad' : 'warn'}>{g.max_days > 0 ? `Quá hạn lâu nhất ${g.max_days} ngày` : 'Chưa đến hạn'}</Pill> },
        ]} />
    </div>
  );
}

// Các chứng từ còn nợ của một khách / nhà cung cấp, xổ ra khi bấm tên ở báo cáo công nợ
function DebtDocList({ g, t, quick, bucket, isKh = true }) {
  const { open } = useApp();
  const type = isKh ? 'kh' : 'ncc';
  return <>
    <Table dense rows={g.list} rowKey="doc_id" foot={{ r: money(g.remaining_due) }}
        onRow={(d) => (d.doc_type === 'don_ban' ? open('order', { id: d.doc_id }) : d.doc_type === 'don_mua' ? open('po', { id: d.doc_id }) : d.doc_type === 'chi_phi' ? open('expense', { id: d.doc_id }) : open('party-detail', { type, id: d.party_id }))}
        rowClass={(d) => (d.due_date && d.due_date < t ? 'row-late' : '')} columns={[
          { key: 'c', label: 'Chứng từ', render: (d) => <>{d.code}<div className="cell-sub">{dmy(d.doc_date)}{d.progress ? ` · đơn ${d.order_code} theo tiến độ ${d.ratio}%` : ''}</div></> },
          { key: 't', label: isKh ? 'Đã giao' : 'Đã nhận', align: 'right', render: (d) => (d.progress ? <>{money(d.due_now)}<div className="cell-sub">đến hạn {d.ratio}% của {money(d.total)}</div></> : money(d.due_now)) },
          { key: 'pd', label: 'Đã trả', align: 'right', render: (d) => money(d.paid_net) },
          { key: 'r', label: 'Còn nợ', align: 'right', render: (d) => quick(d, <b className="dq-amt">{money(d.remaining_due)}</b>) },
          { key: 'h', label: 'Hạn trả', render: (d) => (d.due_date ? dmy(d.due_date) : '—') },
          { key: 'a', label: 'Tuổi nợ', render: (d) => { const b = bucket(d); const n = overdueDays(d, t);
            return quick(d, <span title={agingText(d)}><Pill tone={!(n > 0) ? 'neutral' : n > 30 ? 'bad' : 'warn'}>{n > 0 ? `Quá hạn ${n} ngày` : b}</Pill></span>); } },
        ]} />
    {!isKh && <div className="row" style={{ marginTop: 6 }}><button type="button" className="link-btn small" onClick={() => open('party-detail', { type: 'ncc', id: g.party_id, tab: 'ledger' })}>Xem lịch sử nhập hàng & sổ công nợ {g.party_name} →</button></div>}
  </>;
}

function ExpenseReport() {
  const { open, settings } = useApp();
  const t = todayVN();
  const [view, setView] = useState('item');
  const [period, setPeriod] = usePeriod('month');
  const [range, setRange] = useState({ from: monthStart(addMonths(t, -5)), to: monthEnd(t) });
  const r = useRpcData('rpt_expenses', view === 'item' ? { from: period.from, to: period.to } : { ...range, by: 'month' });
  const rows = r.data || [];
  const total = rows.reduce((s, x) => s + Number(x.amount || 0), 0);
  // Theo khoản mục: chèn dòng tổng của từng nhóm
  const itemRows = []; let last = null;
  for (const x of view === 'item' ? rows : []) {
    if (x.grp !== last) { itemRows.push({ __g: true, id: 'g-' + x.grp, grp: x.grp, amount: x.grp_amount }); last = x.grp; }
    itemRows.push({ ...x, id: x.grp + '|' + x.name });
  }
  // Theo tháng: bảng nhóm × tháng
  const newest = useNewestFirst();
  const asc = []; for (let m = range.from.slice(0, 7) + '-01'; m <= range.to && asc.length < 36; m = addMonths(m, 1)) asc.push(m);
  const months = timeCols(asc, newest);
  const tree = expCats(settings).map((g) => g.group);
  const present = [...new Set(rows.map((x) => x.grp))];
  const groups = [...tree.filter((g) => present.includes(g)), ...present.filter((g) => !tree.includes(g) && g !== 'Hao hụt kho'), ...(present.includes('Hao hụt kho') ? ['Hao hụt kho'] : [])];
  const cell = (g, m) => Number(rows.find((x) => x.grp === g && x.month === m)?.amount || 0);
  const gsum = (g) => months.reduce((s, m) => s + Number(cell(g, m)), 0);
  const msum = (m) => groups.reduce((s, g) => s + Number(cell(g, m)), 0);
  return (
    <div className="stack">
      <div className="row gap">
        <div className="seg"><button className={view === 'item' ? 'on' : ''} onClick={() => setView('item')}>Theo nhóm & khoản mục</button><button className={view === 'month' ? 'on' : ''} onClick={() => setView('month')}>So sánh theo tháng</button></div>
        {view === 'item' ? <PeriodPicker value={period} onChange={setPeriod} /> : <>
          <label className="row gap-s small">Từ tháng <MonthInput value={range.from.slice(0, 7)} max={range.to.slice(0, 7)} onChange={(v) => setRange((x) => ({ ...x, from: v + '-01' }))} aria-label="Từ tháng" /></label>
          <label className="row gap-s small">đến <MonthInput value={range.to.slice(0, 7)} min={range.from.slice(0, 7)} onChange={(v) => setRange((x) => ({ ...x, to: monthEnd(v + '-01') }))} aria-label="Đến tháng" /></label></>}
        <span className="grow" />
        <Btn icon="dl" onClick={() => (view === 'item'
          ? exportXlsx(`chi-phi_${period.from}_${period.to}.xlsx`, [{ name: 'Chi phí', rows, columns: [{ key: 'grp', label: 'Nhóm' }, { key: 'name', label: 'Khoản mục' }, { key: 'count', label: 'Số khoản' }, { key: 'amount', label: 'Tính vào lãi lỗ kỳ này' }] }])
          : exportXlsx(`chi-phi-theo-thang_${range.from}_${range.to}.xlsx`, [{ name: 'Chi phí theo tháng', rows: [...groups.map((g) => ({ g, ...Object.fromEntries(months.map((m) => [m, cell(g, m)])), tot: gsum(g) })), { g: 'Cộng', ...Object.fromEntries(months.map((m) => [m, msum(m)])), tot: total }],
            columns: [{ key: 'g', label: 'Nhóm' }, ...months.map((m) => ({ key: m, label: monthLabel(m) })), { key: 'tot', label: 'Cộng' }] }]))}>Xuất Excel</Btn>
      </div>
      <div className="muted small">Số tiền tính vào lãi lỗ: khoản phân bổ (công cụ dụng cụ, tiền nhà trả trước…) chỉ tính phần của từng tháng. Hao hụt kho (vỡ, lỗi) hiện riêng để đối chiếu.</div>
      <ErrorBox error={r.error} />
      {view === 'item' ? (
        <Table dense rows={r.data ? itemRows : null} rowClass={(x) => (x.__g ? 'row-group' : '')} empty="Không có chi phí trong kỳ" foot={{ n: 'Cộng', a: money(total) }}
          onRow={(x) => !x.__g && open('drill', { metric: 'opex', label: 'Chi phí vận hành', how: 'Từng khoản chi phí (đã chia phân bổ) và hao hụt kho trong kỳ.', from: period.from, to: period.to })} columns={[
          { key: 'n', label: 'Nhóm / khoản mục', render: (x) => (x.__g ? x.grp : <span style={{ paddingLeft: 16, display: 'inline-block' }}>{x.name}{x.has_alloc && <span className="muted small"> · có phân bổ</span>}</span>) },
          { key: 'c', label: 'Số khoản', align: 'right', render: (x) => (x.__g ? '' : x.count) },
          { key: 's', label: 'Tỷ trọng', render: (x) => <div className="share"><i style={{ width: `${total ? (x.amount / total) * 100 : 0}%`, opacity: x.__g ? 1 : 0.55 }} /><span>{total ? pct(x.amount / total) : '—'}</span></div> },
          { key: 'a', label: 'Số tiền', align: 'right', render: (x) => (x.__g ? <b>{money(x.amount)}</b> : money(x.amount)) },
        ]} />
      ) : (
        <div className="table-wrap">
          <table className="tbl dense">
            <thead><tr><th>Nhóm chi phí</th>{months.map((m) => <th key={m} className="r">{monthLabel(m)}</th>)}<th className="r">Cộng</th></tr></thead>
            <tbody>{groups.length === 0 && <tr><td colSpan={months.length + 2} className="tbl-empty">Không có chi phí</td></tr>}
              {groups.map((g) => <tr key={g}><td>{g}</td>{months.map((m) => <td key={m} className="r num">{cell(g, m) ? money(cell(g, m)) : '—'}</td>)}<td className="r num strong">{money(gsum(g))}</td></tr>)}</tbody>
            <tfoot><tr><td>Cộng</td>{months.map((m) => <td key={m} className="r num">{money(msum(m))}</td>)}<td className="r num">{money(total)}</td></tr></tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
