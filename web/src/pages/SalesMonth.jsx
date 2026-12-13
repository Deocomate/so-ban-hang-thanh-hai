// Báo cáo → Báo cáo tháng: hàng bán theo từng tháng, cùng kiểu với Sổ công nợ NCC — mỗi lần giao một nhóm (ngày, khách, tên hàng, số lượng,
// đơn giá, thành tiền), ô vận chuyển (cước, đơn vị vận chuyển, đã trả cước chưa), khách phải trả, tình trạng TT, tiền về đâu; bảng trả hàng
// và tổng hợp 12 tháng. Đơn vị vận chuyển / tình trạng chọn tay lưu trên phiếu giao, trống thì tự tính.
import React, { useMemo, useState } from 'react';
import { useApp, useRpcData, useAction } from '../lib/store.jsx';
import { money, qty as fq, dmy, todayVN } from '../lib/format.js';
import { exportXlsx } from '../lib/excel.js';
import { Btn, Select, Loading, ErrorBox, Table, Section } from '../components/ui.jsx';
import { OptionPill, ShipCarrierCell, ShipPaidCell, PAY_ST } from '../components/StatusCells.jsx';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const mOf = (x) => Number(x.day.slice(5, 7));
const sum = (list, k = 'amount') => list.reduce((t, x) => t + (x[k] || 0), 0);
const pad = (m) => String(m).padStart(2, '0');
const firstOf = (ls) => ls.filter((l, i) => i === 0 || ls[i - 1].delivery_id !== l.delivery_id);

// Tình trạng TT của khách: Chưa TT / TT TM / CK Công ty / CK HKD / CK Mẹ / CK Mai. Chưa chọn thì tự tính theo công nợ và quỹ đã nhận tiền
function SalePay({ id, g, options, canEdit }) {
  const { run } = useAction();
  return <OptionPill value={g.pay_status} auto={g.pay_auto} options={options} canEdit={canEdit}
    autoHint={g.debt > 0 ? `Tự tính: khách còn nợ ${money(g.debt)}` : `Tự tính theo quỹ nhận tiền${g.funds.length ? ` (${g.funds.join(', ')})` : ''}`}
    save={(v) => run('set_sale_pay_status', { delivery_ids: [id], status: v })} />;
}

const Kpi = ({ label, value, sub, hero }) => (
  <div className={`kpi${hero ? ' key' : ''}`}><span className="kpi-label">{label}</span><span className="kpi-value">{money(value)}</span>{sub && <span className="kpi-sub">{sub}</span>}</div>
);

export function SalesMonthReport() {
  const { open, can, toast } = useApp();
  const [pdfBusy, setPdfBusy] = useState(false);
  const canEdit = can('ban_hang');
  const today = todayVN();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [month, setMonth] = useState(Number(today.slice(5, 7))); // 0 = cả năm
  const { data: d, error } = useRpcData('rpt_sales_month', { year });
  const years = useMemo(() => Array.from({ length: 6 }, (_, i) => thisYear - i).map((y) => ({ value: y, label: `Năm ${y}` })), [thisYear]);
  const lines = d?.lines || [];
  const g = (id) => d?.groups?.[id] || { ship: 0, total: 0, debt: 0, funds: [] };
  const stOf = (id) => g(id).pay_status || g(id).pay_auto;
  const unpaidOf = (id) => stOf(id) === 'Chưa TT';
  // Đã chọn tay một hình thức thanh toán (TT TM, CK…) thì coi như khách đã trả đủ lần giao đó: không ghi còn nợ
  const debtOf = (id) => (unpaidOf(id) ? g(id).debt : 0);
  const shipSt = (id) => g(id).ship_paid || g(id).ship_paid_auto;
  // Tổng hợp từng tháng (và cả năm)
  const stat = (ls, rets) => {
    const fs = firstOf(ls); const ids = fs.map((l) => l.delivery_id);
    return { goods: sum(ls), ship: ids.reduce((t, id) => t + g(id).ship, 0), ret: sum(rets), dels: ids.length,
      custs: new Set(fs.map((l) => l.customer_name)).size,
      debt: ids.reduce((t, id) => t + debtOf(id), 0), unpaid: ids.filter(unpaidOf).length,
      shipOwe: ids.filter((id) => shipSt(id) === 'chua').reduce((t, id) => t + g(id).ship, 0),
      shipUnk: ids.filter((id) => g(id).ship > 0 && !shipSt(id)).length };
  };
  const byMonth = useMemo(() => MONTHS.map((m) => ({ key: m, month: m, lines: lines.filter((l) => mOf(l) === m), ...stat(lines.filter((l) => mOf(l) === m), (d?.returns || []).filter((r) => mOf(r) === m)) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [d]);
  const shown = month ? byMonth[month - 1].lines : lines;
  const rets = (d?.returns || []).filter((r) => !month || mOf(r) === month);
  const s = month ? byMonth[month - 1] : stat(lines, d?.returns || []);
  const tag = month ? `T${month}` : `năm ${year}`;
  // Như bảng tính: ngày, khách chỉ ghi ở dòng đầu của mỗi lần giao. Bấm tên khách: đơn đặt hàng mở hóa đơn của lần giao, đơn bán sẵn mở chính đơn (hóa đơn)
  let last = null;
  const rows = shown.map((l) => { const first = l.delivery_id !== last; last = l.delivery_id; return { ...l, first }; });
  const goodsOf = {};
  for (const l of shown) goodsOf[l.delivery_id] = (goodsOf[l.delivery_id] || 0) + l.amount;
  let lastR = null;
  const retRows = rets.map((r) => { const first = r.return_id !== lastR; lastR = r.return_id; return { ...r, first }; });

  const ex = (l, i, ls) => (i === 0 || ls[i - 1].delivery_id !== l.delivery_id
    ? { ...l, g_goods: sum(ls.filter((x) => x.delivery_id === l.delivery_id)), g_ship: g(l.delivery_id).ship || '', g_carrier: g(l.delivery_id).carrier || g(l.delivery_id).carrier_auto || '',
      g_ship_paid: PAY_ST[shipSt(l.delivery_id)] || '', g_st: stOf(l.delivery_id), g_debt: debtOf(l.delivery_id) || '' }
    : l);
  const cols = [{ key: 'day', label: 'Ngày', type: 'date' }, { key: 'customer_name', label: 'Khách hàng', width: 24 }, { key: 'product_name', label: 'Tên hàng', width: 44 }, { key: 'unit', label: 'ĐVT' },
    { key: 'qty', label: 'Số lượng' }, { key: 'price', label: 'Đơn giá' }, { key: 'amount', label: 'Thành tiền', width: 14 }, { key: 'g_goods', label: 'Tổng tiền hàng', width: 14 },
    { key: 'g_st', label: 'Tình trạng TT', width: 13 }, { key: 'g_debt', label: 'Khách còn nợ', width: 14 },
    { key: 'g_ship', label: 'Tiền VC', width: 12 }, { key: 'g_carrier', label: 'Đơn vị VC', width: 16 }, { key: 'g_ship_paid', label: 'TT', width: 10 },
    { key: 'delivery_code', label: 'Phiếu giao' }, { key: 'order_code', label: 'Đơn hàng' }];
  const doExport = () => exportXlsx(`bao-cao-thang-${year}.xlsx`, [
    { name: `Tổng hợp ${year}`, rows: [...byMonth.map((m) => ({ m: `Tháng ${m.month}`, dels: m.dels, goods: m.goods, ship: m.ship, ret: m.ret, debt: m.debt, shipOwe: m.shipOwe })),
      { m: `Cả năm ${year}`, dels: sum(byMonth, 'dels'), goods: sum(byMonth, 'goods'), ship: sum(byMonth, 'ship'), ret: sum(byMonth, 'ret'), debt: sum(byMonth, 'debt'), shipOwe: sum(byMonth, 'shipOwe') }],
    columns: [{ key: 'm', label: 'Tháng' }, { key: 'dels', label: 'Lần giao' }, { key: 'goods', label: 'Tiền hàng', width: 16 }, { key: 'ship', label: 'Vận chuyển', width: 14 },
      { key: 'ret', label: 'Trả hàng', width: 14 }, { key: 'debt', label: 'Khách còn nợ', width: 16 }, { key: 'shipOwe', label: 'Cước chưa trả', width: 16 }] },
    ...byMonth.filter((m) => m.lines.length).map((m) => ({ name: `T${pad(m.month)}.${year}`, rows: [...m.lines.map(ex), { product_name: 'TỔNG CỘNG', amount: m.goods, g_goods: m.goods, g_ship: m.ship, g_debt: m.debt }], columns: cols })),
    { name: 'Trả hàng', rows: d?.returns || [], columns: [{ key: 'day', label: 'Ngày', type: 'date' }, { key: 'code', label: 'Phiếu trả' }, { key: 'customer_name', label: 'Khách hàng', width: 24 },
      { key: 'product_name', label: 'Tên hàng', width: 44 }, { key: 'unit', label: 'ĐVT' }, { key: 'qty', label: 'Số lượng' }, { key: 'amount', label: 'Thành tiền', width: 14 }] },
  ]);
  // Xuất PDF đúng tháng / cả năm đang xem: các ô tóm tắt và các bảng như trên trang
  const doPdf = async () => {
    setPdfBusy(true);
    try {
      const { reportPdf, downloadPdf, ORANGE } = await import('../lib/docs/report-pdf.js');
      const R = 'right'; const RED = '#c0392b'; const dash = (v, f = money) => (v ? f(v) : '—'); const b = (text, color) => ({ text, bold: true, color });
      const TAG = month ? `T${pad(month)}.${year}` : `NĂM ${year}`;
      const sections = [];
      if (month) {
        sections.push({ title: `BÁN HÀNG ${TAG}`, total: money(s.goods), color: ORANGE, empty: `Không giao hàng trong tháng ${month}/${year}`,
          columns: [{ h: 'Ngày', w: 32 }, { h: 'Khách hàng', w: 105 }, { h: 'Tên hàng', w: '*' }, { h: 'ĐVT', w: 32 }, { h: 'Số lượng', w: 46, align: R }, { h: 'Đơn giá', w: 52, align: R },
            { h: 'Thành tiền', w: 62, align: R }, { h: 'Tổng tiền hàng', w: 66, align: R }, { h: 'Tình trạng TT', w: 62 }, { h: 'Tiền VC', w: 52, align: R }, { h: 'Đơn vị VC', w: 62 }, { h: 'TT cước', w: 40 }],
          rows: rows.map((r) => {
            if (!r.first) return ['', '', r.product_name, r.unit || '', fq(r.qty), money(r.price), money(r.amount), '', '', '', '', ''];
            const id = r.delivery_id; const gg = g(id); const debt = debtOf(id);
            return [dmy(r.day).slice(0, 5), { text: [{ text: r.customer_name || '', bold: true }, { text: `\n${r.order_code || ''}`, fontSize: 8, color: '#666666' }] },
              r.product_name, r.unit || '', fq(r.qty), money(r.price), money(r.amount), b(money(goodsOf[id])),
              { text: [{ text: stOf(id) || '', color: unpaidOf(id) ? RED : undefined }, debt > 0 ? { text: `\ncòn nợ ${money(debt)}`, fontSize: 8, color: RED } : ''] },
              gg.ship ? money(gg.ship) : '—', gg.carrier || gg.carrier_auto || '', PAY_ST[shipSt(id)] || ''];
          }),
          foot: [{ text: `Tổng tháng ${month}`, colSpan: 6 }, '', '', '', '', '', money(s.goods), money(s.goods), s.debt ? { text: `còn nợ ${money(s.debt)}`, color: RED } : '', money(s.ship), '', ''] });
      } else {
        sections.push({ title: `TỔNG HỢP 12 THÁNG NĂM ${year}`, total: money(s.goods), color: ORANGE,
          columns: [{ h: 'Tháng', w: '*' }, { h: 'Lần giao', w: 60, align: R }, { h: 'Tiền hàng', w: 95, align: R }, { h: 'Vận chuyển', w: 85, align: R }, { h: 'Cước chưa trả', w: 85, align: R }, { h: 'Khách trả hàng', w: 90, align: R }, { h: 'Khách còn nợ', w: 95, align: R }],
          rows: byMonth.map((r) => [b(`Tháng ${r.month}`), dash(r.dels, fq), r.goods ? b(money(r.goods)) : '—', dash(r.ship), r.shipOwe ? { text: money(r.shipOwe), color: RED } : '—', r.ret ? `−${money(r.ret)}` : '—',
            r.debt ? b(money(r.debt), RED) : r.dels ? 'Đã TT đủ' : '—']),
          foot: [`Cả năm ${year}`, fq(sum(byMonth, 'dels')), money(sum(byMonth, 'goods')), money(sum(byMonth, 'ship')), money(sum(byMonth, 'shipOwe')), `−${money(sum(byMonth, 'ret'))}`, money(sum(byMonth, 'debt'))] });
      }
      sections.push({ title: `KHÁCH TRẢ HÀNG ${TAG}`, total: s.ret ? `−${money(s.ret)}` : money(0), empty: month ? `Không có khách trả hàng trong tháng ${month}/${year}` : `Không có khách trả hàng trong năm ${year}`,
        columns: [{ h: 'Ngày', w: 55 }, { h: 'Phiếu trả', w: 90 }, { h: 'Khách hàng', w: 130 }, { h: 'Tên hàng', w: '*' }, { h: 'ĐVT', w: 36 }, { h: 'Số lượng', w: 55, align: R }, { h: 'Thành tiền', w: 75, align: R }],
        rows: retRows.map((r) => [r.first ? dmy(r.day) : '', r.first ? { text: [r.code || '', r.reason ? { text: `\n${r.reason}`, fontSize: 8, color: '#666666' } : ''] } : '', r.first ? b(r.customer_name || '') : '',
          r.product_name, r.unit || '', fq(r.qty), money(r.amount)]),
        foot: [{ text: 'Tổng', colSpan: 6 }, '', '', '', '', '', money(s.ret)] });
      const kpis = [[
        { label: `Tiền hàng ${tag}`, value: s.goods, sub: `${fq(s.dels)} lần giao · ${fq(s.custs)} khách` },
        { label: `Vận chuyển ${tag}`, value: s.ship, sub: [s.shipOwe ? `Chưa trả cước ${money(s.shipOwe)}` : null, s.shipUnk ? `${fq(s.shipUnk)} lần giao chưa ghi TT cước` : null].filter(Boolean).join(' · ') || (s.ship ? 'Đã trả hết cước' : null) },
        { label: `Khách trả hàng ${tag}`, value: s.ret, sub: rets.length ? `${new Set(rets.map((r) => r.return_id)).size} phiếu trả` : null },
        { hero: true, label: `Khách còn nợ ${tag}`, value: s.debt, sub: s.unpaid ? `${fq(s.unpaid)} lần giao Chưa TT` : 'Các lần giao đã thanh toán đủ' },
      ]];
      const per = month ? `tháng ${month}/${year}` : `năm ${year}`;
      await downloadPdf(`bao-cao-thang-ban-hang-${month ? `T${pad(month)}-` : ''}${year}.pdf`,
        () => reportPdf({ title: `BÁO CÁO BÁN HÀNG ${per.toUpperCase()}`, today, kpis, sections, footerText: `Báo cáo bán hàng ${per}` }), toast);
    } finally { setPdfBusy(false); }
  };

  return (
    <div className="stack">
      <div className="row gap-s wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="muted small">Hàng bán theo từng lần giao; vận chuyển (tiền vc, đơn vị, đã trả cước chưa) và khách đã thanh toán bằng gì.</div>
        <div className="row gap-s">
          <Select value={year} onChange={(v) => setYear(Number(v))} options={years} />
          {d && <Btn icon="dl" busy={pdfBusy} onClick={doPdf}>Xuất PDF</Btn>}
          {d && <Btn icon="dl" onClick={doExport}>Xuất Excel</Btn>}
        </div>
      </div>
      <ErrorBox error={error} />
      {!d && !error && <Loading />}
      {d && <>
        <div className="seg dbb-months" role="tablist">
          <button type="button" className={month === 0 ? 'on' : ''} onClick={() => setMonth(0)}>Cả năm</button>
          {MONTHS.map((m) => <button type="button" key={m} className={month === m ? 'on' : ''} onClick={() => setMonth(m)}>T{m}</button>)}
        </div>

        <section className="dbb-panel debt-sum">
          <div className="kpis kpis-4">
            <Kpi label={`Tiền hàng ${tag}`} value={s.goods} sub={`${fq(s.dels)} lần giao · ${fq(s.custs)} khách`} />
            <Kpi label={`Vận chuyển ${tag}`} value={s.ship} sub={[s.shipOwe ? `Chưa trả cước ${money(s.shipOwe)}` : null, s.shipUnk ? `${fq(s.shipUnk)} lần giao chưa ghi TT cước` : null].filter(Boolean).join(' · ') || (s.ship ? 'Đã trả hết cước' : null)} />
            <Kpi label={`Khách trả hàng ${tag}`} value={s.ret} sub={rets.length ? `${new Set(rets.map((r) => r.return_id)).size} phiếu trả` : null} />
            <Kpi hero label={`Khách còn nợ ${tag}`} value={s.debt} sub={s.unpaid ? `${fq(s.unpaid)} lần giao Chưa TT` : 'Các lần giao đã thanh toán đủ'} />
          </div>
        </section>

        {month > 0 && (
          <section className="dbb-panel sbuy-month sm-fit">
            <div className="dbb-bar"><span>BÁN HÀNG T{pad(month)}.{year}</span><b>{money(s.goods)}</b></div>
            <Table dense rowKey="id" rows={rows} onRow={(r) => open('order', { id: r.order_id })} empty={`Không giao hàng trong tháng ${month}/${year}`}
              rowClass={(r) => `${r.first ? 'sbuy-first ' : ''}sbuy-row-${unpaidOf(r.delivery_id) ? 'chua' : 'da'}`}
              columns={[
                { key: 'd', label: 'Ngày', className: 'nowrap', render: (r) => (r.first ? dmy(r.day).slice(0, 5) : '') },
                { key: 'c', label: 'Khách hàng', className: 'sm-cust', render: (r) => (r.first ? <button type="button" className="sm-link" title={`Xem hóa đơn ${r.delivery_code}`}
                  onClick={(e) => { e.stopPropagation(); open('sale-invoice', { orderId: r.order_id, deliveryId: r.kind === 'dat_hang' ? r.delivery_id : null }); }}>
                  <b>{r.customer_name}</b><span className="cell-sub">{r.order_code}</span></button> : '') },
                { key: 'p', label: 'Tên hàng', className: 'sm-prod', render: (r) => r.product_name },
                { key: 'u', label: 'ĐVT', render: (r) => r.unit },
                { key: 'q', label: 'Số lượng', align: 'right', render: (r) => fq(r.qty) },
                { key: 'pr', label: 'Đơn giá', align: 'right', render: (r) => money(r.price) },
                { key: 'a', label: 'Thành tiền', align: 'right', render: (r) => money(r.amount) },
                { key: 'gt', label: 'Tổng tiền hàng', align: 'right', className: 'sbuy-g', render: (r) => (r.first ? <b>{money(goodsOf[r.delivery_id])}</b> : '') },
                { key: 'st', label: 'Tình trạng TT', className: 'sbuy-g sbuy-stcol nowrap', render: (r) => (r.first ? <><SalePay id={r.delivery_id} g={g(r.delivery_id)} options={d.pay_options || []} canEdit={canEdit} />{debtOf(r.delivery_id) > 0 && <div className="cell-sub bad">còn nợ {money(debtOf(r.delivery_id))}</div>}</> : '') },
                { key: 'gs', label: 'Tiền VC', align: 'right', className: 'sbuy-g', render: (r) => (r.first ? (g(r.delivery_id).ship ? money(g(r.delivery_id).ship) : <span className="muted">—</span>) : '') },
                { key: 'gc', label: 'Đơn vị VC', className: 'sbuy-g', render: (r) => (r.first ? <ShipCarrierCell g={g(r.delivery_id)} target={{ delivery_ids: [r.delivery_id] }} options={d.carrier_options || []} canEdit={canEdit} /> : '') },
                { key: 'gsp', label: 'TT', className: 'sbuy-g sbuy-stcol nowrap', render: (r) => (r.first ? <ShipPaidCell g={g(r.delivery_id)} target={{ delivery_ids: [r.delivery_id] }} canEdit={canEdit} /> : '') },
              ]}
              foot={rows.length ? { d: <b>Tổng tháng {month}</b>, a: <b>{money(s.goods)}</b>, gt: <b>{money(s.goods)}</b>, st: s.debt ? <span className="bad">còn nợ {money(s.debt)}</span> : '', gs: <b>{money(s.ship)}</b> } : null} />
          </section>
        )}

        {month === 0 && (
          <Section title={`Tổng hợp 12 tháng năm ${year}`} className="dbb-year">
            <div className="muted small">Bấm vào một tháng để xem chi tiết.</div>
            <Table dense rowKey="key" rows={byMonth} onRow={(r) => setMonth(r.month)} rowClass={(r) => (r.lines.length ? '' : 'dbb-empty')}
              columns={[
                { key: 'm', label: 'Tháng', render: (r) => <b>Tháng {r.month}</b> },
                { key: 'n', label: 'Lần giao', align: 'right', render: (r) => (r.dels ? fq(r.dels) : '—') },
                { key: 'g', label: 'Tiền hàng', align: 'right', render: (r) => (r.goods ? <b>{money(r.goods)}</b> : '—') },
                { key: 's', label: 'Vận chuyển', align: 'right', render: (r) => (r.ship ? money(r.ship) : '—') },
                { key: 'so', label: 'Cước chưa trả', align: 'right', render: (r) => (r.shipOwe ? <span className="bad">{money(r.shipOwe)}</span> : '—') },
                { key: 'r', label: 'Khách trả hàng', align: 'right', render: (r) => (r.ret ? `−${money(r.ret)}` : '—') },
                { key: 'dt', label: 'Khách còn nợ', align: 'right', render: (r) => (r.debt ? <b className="bad">{money(r.debt)}</b> : r.dels ? <span className="good">Đã TT đủ</span> : '—') },
              ]}
              foot={{ m: <b>Cả năm {year}</b>, n: <b>{fq(sum(byMonth, 'dels'))}</b>, g: <b>{money(sum(byMonth, 'goods'))}</b>, s: <b>{money(sum(byMonth, 'ship'))}</b>,
                so: <b className="bad">{money(sum(byMonth, 'shipOwe'))}</b>, r: <b>−{money(sum(byMonth, 'ret'))}</b>, dt: <b className="bad">{money(sum(byMonth, 'debt'))}</b> }} />
          </Section>
        )}

        <section className="dbb-panel sbuy-extra">
          <div className="dbb-bar"><span>KHÁCH TRẢ HÀNG {month ? `T${pad(month)}.${year}` : `NĂM ${year}`}</span><b>{s.ret ? `−${money(s.ret)}` : money(0)}</b></div>
          <Table dense rowKey="id" rows={retRows} onRow={(r) => open('sale-return', { id: r.return_id })} rowClass={(r) => (r.first ? 'sbuy-first' : '')}
            empty={month ? `Không có khách trả hàng trong tháng ${month}/${year}` : `Không có khách trả hàng trong năm ${year}`}
            columns={[
              { key: 'd', label: 'Ngày', className: 'nowrap', render: (r) => (r.first ? dmy(r.day) : '') },
              { key: 'c', label: 'Phiếu trả', className: 'nowrap', render: (r) => (r.first ? <><button type="button" className="sm-link" title={`Xem phiếu trả ${r.code}`}
                onClick={(e) => { e.stopPropagation(); open('sale-return', { id: r.return_id }); }}>{r.code}</button>{r.reason && <div className="cell-sub">{r.reason}</div>}</> : '') },
              { key: 'k', label: 'Khách hàng', render: (r) => (r.first ? <b>{r.customer_name}</b> : '') },
              { key: 'p', label: 'Tên hàng', render: (r) => r.product_name },
              { key: 'u', label: 'ĐVT', render: (r) => r.unit },
              { key: 'q', label: 'Số lượng', align: 'right', render: (r) => fq(r.qty) },
              { key: 'a', label: 'Thành tiền', align: 'right', render: (r) => money(r.amount) },
            ]}
            foot={retRows.length ? { d: <b>Tổng</b>, a: <b>{money(s.ret)}</b> } : null} />
        </section>
      </>}
    </div>
  );
}
