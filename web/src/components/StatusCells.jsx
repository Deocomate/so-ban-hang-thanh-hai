// Ô chọn nhỏ trong bảng tháng (Sổ công nợ NCC, Báo cáo tháng): Đã TT / Chưa TT (xanh / đỏ cam) và đơn vị vận chuyển.
// Giá trị chọn tay lưu cố định; chưa chọn thì hiện giá trị tự tính (màu nhạt, có viền). Lưu xong mới đổi hẳn, lỗi thì quay lại.
import React, { useEffect, useState } from 'react';
import { Btn } from './ui.jsx';
import { useAction } from '../lib/store.jsx';
import { money } from '../lib/format.js';

export const PAY_ST = { da: 'Đã TT', chua: 'Chưa TT' };
const stop = (e) => e.stopPropagation();

// value: chọn tay ('da' | 'chua' | null); auto: tự tính ('da' | 'chua' | null); save(next) → Promise<bool>
export function StatusPill({ value, auto, save, canEdit, autoHint = 'Tự tính', label = 'Tình trạng thanh toán', empty = 'Chọn' }) {
  const [st, setSt] = useState(value || null);
  useEffect(() => setSt(value || null), [value]);
  const cur = st || auto || null;
  const cls = `sbuy-st ${cur || 'none'}${st ? '' : ' auto'}`;
  const tip = st ? 'Đã chọn tay' : `${autoHint} — chọn để ghi cố định`;
  if (!canEdit) return cur ? <span className={cls} title={tip}>{PAY_ST[cur]}</span> : <span className="muted">—</span>;
  const pick = async (v) => {
    const next = v === 'auto' ? null : v || null; const prev = st; setSt(next);
    if (!(await save(next))) setSt(prev);
  };
  return (
    <select className={cls} value={cur || ''} title={tip} aria-label={label} onClick={stop} onChange={(e) => pick(e.target.value)}>
      {!cur && <option value="">{empty}</option>}
      <option value="da">Đã TT</option>
      <option value="chua">Chưa TT</option>
      {st && <option value="auto">↺ Bỏ chọn{auto ? ` (tự tính: ${PAY_ST[auto]})` : ''}</option>}
    </select>
  );
}

// Đơn vị vận chuyển: chọn trong danh sách, "+ Thêm đơn vị…" để thêm mới. value: chọn tay; auto: tự lấy theo chuyến xe / vận đơn
export function CarrierCell({ value, auto, options, save, addOption, canEdit }) {
  const [cur, setCur] = useState(value || '');
  const [adding, setAdding] = useState(false);
  const [txt, setTxt] = useState('');
  useEffect(() => setCur(value || ''), [value]);
  if (!canEdit) return cur ? <span>{cur}</span> : auto ? <span className="muted">{auto}</span> : <span className="muted">—</span>;
  const pick = async (v) => {
    if (v === '__add') { setAdding(true); return; }
    const prev = cur; setCur(v);
    if (!(await save(v || null))) setCur(prev);
  };
  const add = async () => {
    const v = txt.trim(); if (!v) return;
    const opts = await addOption(v);
    if (!opts) return;
    const name = opts.find((o) => o.toLowerCase() === v.toLowerCase()) || v;
    setAdding(false); setTxt(''); pick(name);
  };
  if (adding) {
    return (
      <span className="ship-add" onClick={stop}>
        <input autoFocus value={txt} maxLength={60} placeholder="Tên đơn vị" onChange={(e) => setTxt(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } if (e.key === 'Escape') setAdding(false); }} />
        <Btn small kind="primary" onClick={add}>Thêm</Btn>
      </span>
    );
  }
  const list = cur && !options.includes(cur) ? [cur, ...options] : options;
  return (
    <select className={`ship-carrier${cur ? '' : ' auto'}`} value={cur} onClick={stop} onChange={(e) => pick(e.target.value)} aria-label="Đơn vị vận chuyển"
      title={cur ? 'Đã chọn tay' : auto ? `Tự lấy: ${auto}` : 'Chọn đơn vị vận chuyển'}>
      <option value="">{auto ? `${auto}` : 'Chọn đơn vị'}</option>
      {list.map((o) => <option key={o} value={o}>{o}</option>)}
      <option value="__add">+ Thêm đơn vị…</option>
    </select>
  );
}

// Ô Vận chuyển: cước ở trên; dưới là đơn vị vận chuyển và đã trả cước chưa.
// g: { ship, carrier, carrier_auto, ship_paid, ship_paid_auto }; target: { delivery_ids } (phiếu giao) hoặc { receipt_ids } (phiếu nhập)
export function ShipCell({ g, target, options, canEdit }) {
  const { run } = useAction();
  const save = (patch) => run('set_ship_info', { ...target, ...patch });
  const addOption = async (v) => (await run('set_ship_info', { add_option: v }))?.options;
  return (
    <div className="ship-cell">
      <b className="num">{g.ship ? money(g.ship) : <span className="muted">—</span>}</b>
      <div className="ship-sub">
        <CarrierCell value={g.carrier} auto={g.carrier_auto} options={options} canEdit={canEdit} save={(v) => save({ carrier: v })} addOption={addOption} />
        {(g.ship > 0 || g.ship_paid) && <StatusPill value={g.ship_paid} auto={g.ship_paid_auto} canEdit={canEdit} label="Đã trả cước vận chuyển chưa" empty="TT cước?"
          autoHint="Tự tính theo phiếu chi trả lái xe" save={(v) => save({ paid: v })} />}
      </div>
    </div>
  );
}

// Ô chọn một trong nhiều lựa chọn (vd. Tình trạng TT: Chưa TT, TT TM, CK Công ty…): "Chưa TT" màu đỏ cam, còn lại màu xanh
export function OptionPill({ value, auto, options, save, canEdit, autoHint = 'Tự tính', label = 'Tình trạng thanh toán', unpaid = 'Chưa TT' }) {
  const [v, setV] = useState(value || null);
  useEffect(() => setV(value || null), [value]);
  const cur = v || auto || null;
  const cls = `sbuy-st ${!cur ? 'none' : cur === unpaid ? 'chua' : 'da'}${v ? '' : ' auto'}`;
  const tip = v ? 'Đã chọn tay' : `${autoHint} — chọn để ghi cố định`;
  if (!canEdit) return cur ? <span className={cls} title={tip}>{cur}</span> : <span className="muted">—</span>;
  const pick = async (x) => {
    const next = x === '__auto' ? null : x || null; const prev = v; setV(next);
    if (!(await save(next))) setV(prev);
  };
  const list = cur && !options.includes(cur) ? [cur, ...options] : options;
  return (
    <select className={cls} value={cur || ''} title={tip} aria-label={label} onClick={stop} onChange={(e) => pick(e.target.value)}>
      {!cur && <option value="">Chọn</option>}
      {list.map((o) => <option key={o} value={o}>{o}</option>)}
      {v && <option value="__auto">↺ Bỏ chọn{auto ? ` (tự tính: ${auto})` : ''}</option>}
    </select>
  );
}

// Ba ô vận chuyển tách riêng (Báo cáo tháng): Đơn vị v/c và Đã TT / Chưa TT cước
export function useShipSave(target) {
  const { run } = useAction();
  return {
    save: (patch) => run('set_ship_info', { ...target, ...patch }),
    addOption: async (v) => (await run('set_ship_info', { add_option: v }))?.options,
  };
}
export function ShipCarrierCell({ g, target, options, canEdit }) {
  const s = useShipSave(target);
  return <CarrierCell value={g.carrier} auto={g.carrier_auto} options={options} canEdit={canEdit} save={(v) => s.save({ carrier: v })} addOption={s.addOption} />;
}
export function ShipPaidCell({ g, target, canEdit }) {
  const s = useShipSave(target);
  if (!(g.ship > 0) && !g.ship_paid) return <span className="muted">—</span>;
  return <StatusPill value={g.ship_paid} auto={g.ship_paid_auto} canEdit={canEdit} label="Đã trả cước vận chuyển chưa" empty="Chọn"
    autoHint="Tự tính theo phiếu chi trả lái xe" save={(v) => s.save({ paid: v })} />;
}
