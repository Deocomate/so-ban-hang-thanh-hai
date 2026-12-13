// Tóm tắt công nợ ở đầu trang Sổ công nợ / Thanh Hải Xưởng: 4 ô (phát sinh, đã trả, còn nợ của hàng tháng đó, tổng còn nợ).
// Phát sinh tháng = hàng nhập (gồm vận chuyển) − trả hàng + chi phí khác. Tiền trả cấn vào nợ cũ nhất trước (nợ năm trước, rồi tháng 1, 2…),
// nên "còn nợ hàng tháng này" cập nhật cả khi trả sau tháng nhập.
import React from 'react';
import { money } from '../lib/format.js';

// opening: nợ chuyển từ năm trước; months: [{ charge, paid }] 12 tháng → mỗi tháng thêm opening (nợ đầu tháng), closing (cộng dồn), end (nợ cuối tháng = hàng nhập − trả hàng + chi phí khác − đã trả, chỉ tính trong tháng),
// left (còn nợ của hàng tháng đó)
export function debtByMonth(opening, months) {
  let pool = Math.max(-opening, 0) + months.reduce((t, m) => t + m.paid + Math.max(-m.charge, 0), 0);
  const take = (v) => { const x = Math.min(Math.max(v, 0), pool); pool -= x; return v > 0 ? v - x : 0; };
  const openLeft = take(opening);
  let bal = opening;
  const rows = months.map((m) => {
    const r = { ...m, opening: bal, closing: bal + m.charge - m.paid, end: m.charge - m.paid };
    bal = r.closing;
    return r;
  });
  for (const r of rows) r.left = take(r.charge);
  return { rows, openLeft, total: bal };
}

const Kpi = ({ label, value, sub, hero, tone }) => (
  <div className={`kpi${hero ? ' key' : ''}${tone ? ` tone-${tone}` : ''}`}><span className="kpi-label">{label}</span><span className="kpi-value">{money(value)}</span>{sub && <span className="kpi-sub">{sub}</span>}</div>
);

// Cách tính phát sinh viết gọn, chỉ ghi phần có số
const chargeNote = (r) => [`Hàng nhập ${money(r.buy)}`, r.ret ? `trả hàng −${money(r.ret)}` : null, r.cost ? `chi phí khác +${money(r.cost)}` : null].filter(Boolean).join(' · ');

export function DebtSummary({ debt, month, year }) {
  const { rows, openLeft, total } = debt;
  const y = rows.reduce((t, r) => ({ buy: t.buy + r.buy, ret: t.ret + r.ret, cost: t.cost + r.cost, charge: t.charge + r.charge, paid: t.paid + r.paid }), { buy: 0, ret: 0, cost: 0, charge: 0, paid: 0 });
  const r = month ? rows[month - 1] : y;
  const tag = month ? `T${month}` : `năm ${year}`;
  return (
    <section className="dbb-panel debt-sum">
      <div className="kpis kpis-4">
        <Kpi tone="warn" label={`Phát sinh ${tag}`} value={r.charge} sub={chargeNote(r)} />
        <Kpi tone="good" label={`Đã trả ${tag}`} value={r.paid} sub={month ? 'Gồm cả tiền trả cho hàng tháng trước' : 'Theo bảng Thanh toán'} />
        {month
          ? <Kpi tone="bad" label={`Còn nợ hàng ${tag}`} value={r.left} sub={r.charge > 0 ? `Đã cấn ${money(r.charge - r.left)} (tính đến nay)` : null} />
          : <Kpi tone="bad" label={`Nợ từ trước năm ${year}`} value={rows[0].opening} sub={rows[0].opening > 0 ? (openLeft ? `Còn ${money(openLeft)} chưa trả` : 'Đã trả hết') : null} />}
        <Kpi hero label="Tổng còn nợ" value={total} sub={`Đến hết ${year === Number(new Date().getFullYear()) ? 'hôm nay' : `năm ${year}`}, cả các tháng trước`} />
      </div>
    </section>
  );
}
