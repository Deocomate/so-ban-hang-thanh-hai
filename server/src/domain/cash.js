// Thu chi tiền (phiếu thu/chi, phân bổ vào chứng từ, phí sàn), hủy phiếu, chi phí phân nhóm + phân bổ dần.
import { ctx, fail, one, all, run, insert, uuid, nowIso, num, int, bool, nz, trimNz, rnd, asDate, today, json, vnd } from '../lib/context.js';
import { checkTxnDate } from './order-rules.js';
import { requirePerm, checkDate, nextCode, once, bookSettings, setting, can } from './access.js';
import { DEFAULT_EXPENSE_CATS } from './books.js';
import { logOrder } from './order-log.js';

// Nhóm lớn của 1 khoản mục (theo danh mục của sổ; tên cũ trước bản phân nhóm cũng được hiểu)
const LEGACY_GROUPS = {
  'thuê mặt bằng': 'Mặt bằng', 'điện nước - vận hành': 'Điện, nước, internet', 'quảng cáo - marketing': 'Marketing',
  'vận chuyển': 'Chi phí bán hàng', 'bao bì - đóng gói': 'Chi phí bán hàng', 'phí sàn tmđt': 'Chi phí bán hàng',
  'phí ngân hàng': 'Chi phí bán hàng', 'nhân sự': 'Nhân sự',
};
export function expenseGroupOf(book, cat) {
  const c = String(cat ?? '').trim().toLowerCase();
  const cats = bookSettings(book).expense_cats || DEFAULT_EXPENSE_CATS;
  for (const g of cats) {
    if (String(g.group).toLowerCase() === c || (g.items || []).some((i) => String(i).toLowerCase() === c)) return g.group;
  }
  return LEGACY_GROUPS[c] || 'Quản lý & khác';
}

export function insertExpense(book, e, prefix = 'CP') {
  const id = uuid();
  const code = nextCode(book, prefix);
  insert('expenses', { id, book_id: book, code, created_by: ctx.uid, created_at: nowIso(), alloc_months: 1, ...e,
    expense_group: trimNz(e.expense_group) || expenseGroupOf(book, e.category) });
  return one(`select * from expenses where id = ?`, id);
}

// Ghi một khoản phân bổ. Hóa đơn HD lập từ đơn đặt hàng (doc_type 'hoa_don', doc_id là phiếu giao) lưu vào đơn đặt
// kèm delivery_id, để tiền đã thu của đơn không đổi mà vẫn biết khoản thu trừ vào hóa đơn nào (như KiotViet).
// purpose (chỉ tiền của đơn bán): 'coc' tiền đặt cọc / 'thanh_toan' khách chuyển thêm; trống = suy theo ngày như dữ liệu cũ
export function insertAlloc(book, paymentId, docType, docId, amount, purpose = null) {
  const pur = purpose === 'coc' || purpose === 'thanh_toan' ? purpose : null;
  if (docType === 'hoa_don') {
    const d = one(`select order_id from deliveries where id = ? and book_id = ?`, docId, book);
    if (!d) fail('Không tìm thấy hóa đơn cần thanh toán');
    insert('payment_allocations', { id: uuid(), payment_id: paymentId, book_id: book, doc_type: 'don_ban', doc_id: d.order_id, delivery_id: docId, amount, purpose: pur });
    return d.order_id;
  }
  insert('payment_allocations', { id: uuid(), payment_id: paymentId, book_id: book, doc_type: docType, doc_id: docId, amount, purpose: docType === 'don_ban' ? pur : null });
  return docType === 'don_ban' ? docId : null;
}

// Gợi ý phân bổ: trả các khoản đã đến hạn (hàng đã giao/nhận, nợ đầu kỳ) – khoản ghi nhận nợ sớm nhất trước
export function suggestAlloc(book, ptype, party, amount) {
  let left = amount; const res = [];
  for (const d of all(`select * from v_open_docs where book_id = ? and party_type = ? and party_id = ? and status <> 'huy' and remaining_due > 0
      order by debt_date, doc_date, code`, book, ptype, party)) {
    if (left <= 0) break;
    const a = Math.min(d.remaining_due, d.remaining_total, left);
    if (a > 0) { res.push({ doc_type: d.doc_type, doc_id: d.doc_id, amount: a }); left -= a; }
  }
  return res;
}

// prev: phiếu đang sửa (giữ mã, loại phiếu); các khoản phân bổ cũ bị xóa rồi ghi lại như lập phiếu mới
export function doPayment(book, p, prev = null) {
  const k = prev ? prev.kind : p.kind;
  const dir = ['thu_khach', 'ncc_hoan', 'thu_khac', 'gop_von'].includes(k) ? 'thu'
    : ['hoan_khach', 'tra_ncc', 'chi_phi', 'chi_khac', 'rut_von'].includes(k) ? 'chi' : k === 'chuyen_quy' ? 'chuyen' : null;
  if (!dir) fail('Loại phiếu thu/chi không hợp lệ');
  const pt = ['thu_khach', 'hoan_khach'].includes(k) ? 'kh' : ['tra_ncc', 'ncc_hoan'].includes(k) ? 'ncc' : null;
  const amt = rnd(num(p.amount));
  if (amt == null || amt <= 0) fail('Số tiền phải lớn hơn 0');
  const fee = rnd(num(p.fee)) ?? 0;
  if (fee < 0) fail('Phí không được âm');
  if (fee > 0 && k !== 'thu_khach') fail('Chỉ phiếu thu tiền khách mới có phí sàn/thu hộ');
  if (fee >= amt) fail('Phí sàn phải nhỏ hơn số tiền thu');
  const d = asDate(p.date) || today();
  checkDate(book, d);
  const fid = p.fund_id; let tfid = nz(p.to_fund_id); let pid = nz(p.party_id);
  if (!one(`select 1 from funds where id = ? and book_id = ? and active = 1`, fid, book)) fail('Chưa chọn quỹ / tài khoản hợp lệ');
  if (dir === 'chuyen') {
    if (!tfid || tfid === fid || !one(`select 1 from funds where id = ? and book_id = ?`, tfid, book)) fail('Chọn quỹ nhận khác quỹ chuyển');
  } else tfid = null;
  if (pt === 'kh' && (!pid || !one(`select 1 from customers where id = ? and book_id = ?`, pid, book))) fail('Chưa chọn khách hàng');
  if (pt === 'ncc' && (!pid || !one(`select 1 from suppliers where id = ? and book_id = ?`, pid, book))) fail('Chưa chọn nhà cung cấp');
  if (!pt) pid = null;

  const code = prev ? prev.code : nextCode(book, dir === 'thu' ? 'PT' : dir === 'chi' ? 'PC' : 'CQ');
  const keptPurpose = new Map();
  const payId = prev ? prev.id : uuid();
  if (prev) {
    run(`update payments set pay_date = ?, fund_id = ?, to_fund_id = ?, party_id = ?, amount = ?, fee = ?, method = ?, note = ?, ref_no = ? where id = ?`,
      d, fid, tfid, pid, amt, fee, p.method ?? null, p.note ?? null, trimNz(p.ref_no), payId);
    // Sửa phiếu: giữ phân loại cọc / thanh toán của từng chứng từ khi gửi lên không nói rõ
    for (const a of all(`select doc_type, doc_id, delivery_id, purpose from payment_allocations where payment_id = ? and purpose is not null`, payId)) {
      keptPurpose.set(`${a.doc_id}|${a.delivery_id || ''}`, a.purpose);
    }
    run(`delete from payment_allocations where payment_id = ?`, payId);
  } else {
    insert('payments', { id: payId, book_id: book, code, pay_date: d, kind: k, direction: dir, fund_id: fid, to_fund_id: tfid, party_type: pt, party_id: pid,
      amount: amt, fee, method: p.method ?? null, note: p.note ?? null, ref_no: trimNz(p.ref_no), created_by: ctx.uid, created_at: nowIso() });
  }

  let al = Array.isArray(p.allocations) ? p.allocations : [];
  if (!al.length && bool(p.auto_allocate) === true &&['thu_khach', 'tra_ncc'].includes(k)) al = suggestAlloc(book, pt, pid, amt);
  let tot = 0;
  for (const a of al) {
    const dt = a.doc_type; const aa = rnd(num(a.amount));
    if (aa == null || aa <= 0) continue;
    if (!((['thu_khach', 'hoan_khach'].includes(k) && ['don_ban', 'no_dau_ky'].includes(dt)) || (k === 'thu_khach' && dt === 'hoa_don')
      || (['tra_ncc', 'ncc_hoan'].includes(k) && ['don_mua', 'no_dau_ky', 'chi_phi'].includes(dt))
      || (k === 'chi_phi' && dt === 'chi_phi'))) fail(`Phiếu "${k}" không thể gắn với loại chứng từ này`);
    const doc = one(`select * from v_open_docs where book_id = ? and doc_type = ? and doc_id = ?`, book, dt, a.doc_id);
    if (!doc) fail('Không tìm thấy chứng từ cần thanh toán');
    if (pt && doc.party_id !== pid) fail(`Chứng từ ${doc.code} không thuộc đối tượng của phiếu`);
    if (k === 'chi_phi' && doc.party_id != null) fail(`Chi phí ${doc.code} ghi nợ nhà cung cấp — hãy dùng phiếu "Trả tiền nhà cung cấp"`);
    if (doc.status === 'huy' && !['hoan_khach', 'ncc_hoan'].includes(k)) fail(`Chứng từ ${doc.code} đã hủy`);
    if (['thu_khach', 'tra_ncc', 'chi_phi'].includes(k)) {
      const lim = doc.remaining_total;
      if (aa > lim) fail(`Số tiền gắn cho ${doc.code} (${aa}) vượt số còn phải trả (${Math.max(lim, 0)})`);
    } else {
      const lim = dt === 'no_dau_ky' ? -doc.remaining_total : doc.paid_net - doc.due_now;
      if (aa > lim) fail(`Số tiền hoàn cho ${doc.code} (${aa}) vượt số đã trả dư (${Math.max(lim, 0)})`);
    }
    const keyOf = dt === 'hoa_don' ? `${one(`select order_id from deliveries where id = ?`, a.doc_id)?.order_id}|${a.doc_id}` : `${a.doc_id}|`;
    const orderId = insertAlloc(book, payId, dt, a.doc_id, aa, a.purpose ?? keptPurpose.get(keyOf) ?? null);
    if (orderId) {
      const fund = one(`select name from funds where id = ?`, fid)?.name;
      logOrder(orderId, prev ? 'sua_phieu' : k === 'hoan_khach' ? 'hoan_tien' : 'thu_tien', `${prev ? 'Sửa phiếu' : k === 'hoan_khach' ? 'Hoàn tiền cho khách' : 'Thu tiền'} – phiếu ${code}${dt === 'hoa_don' ? ` cho hóa đơn ${doc.code}` : ''}: ${vnd(aa)}`,
        [fund ? `${k === 'hoan_khach' ? 'Chi từ' : 'Vào'} quỹ: ${fund}` : null, aa !== amt ? `Phiếu ${vnd(amt)}, phần cho đơn này ${vnd(aa)}` : null, trimNz(p.note) ? `Ghi chú: ${p.note}` : null].filter(Boolean));
    }
    tot += aa;
  }
  if (tot > amt) fail(`Số tiền trả cho các chứng từ (${vnd(tot)}) nhiều hơn số tiền phiếu (${vnd(amt)}). Hãy bớt tiền ở từng chứng từ hoặc tăng số tiền phiếu lên ${vnd(tot)}.`);
  if (k === 'chi_phi' && tot !== amt) fail('Phiếu chi phí phải gắn đủ vào khoản chi phí. Khoản chi không có chứng từ hãy chọn "Chi khác".');

  // Phí sàn: một khoản chi phí đã trả theo phiếu; sửa phiếu thì sửa khoản đó (phí về 0 thì hủy khoản)
  const feeExp = prev ? one(`select id from expenses where settled_payment_id = ? and voided = 0`, payId) : null;
  if (feeExp) {
    if (fee > 0) run(`update expenses set exp_date = ?, amount = ? where id = ?`, d, fee, feeExp.id);
    else run(`update expenses set voided = 1, void_reason = ? where id = ?`, 'Bỏ phí khi sửa phiếu ' + code, feeExp.id);
  } else if (fee > 0) {
    insertExpense(book, { exp_date: d, category: nz(p.fee_category) || setting(book, 'fee_category') || 'Phí sàn TMĐT',
      description: nz(p.fee_note) || 'Phí sàn / thu hộ trừ vào phiếu ' + code, amount: fee, settled_payment_id: payId });
  }
  return { id: payId, code, allocated: tot, unallocated: amt - tot };
}

// Thu / chi bằng ngoại tệ: số tiền quy đổi ra đồng theo tỷ giá (mặc định tỷ giá đang khai ở Thiết lập → Quản lý tiền tệ)
function withFx(b, p) {
  if (!p.fx) return p;
  const code = String(p.fx.code ?? '').toUpperCase();
  const cur = (bookSettings(b).currencies || []).find((c) => c.code === code);
  if (!cur) fail(`Chưa khai ngoại tệ ${code} (Thiết lập → Quản lý tiền tệ)`);
  const amt = num(p.fx.amount); const rate = num(p.fx.rate) ?? cur.rate;
  if (!(amt > 0) || !(rate > 0)) fail('Nhập số tiền ngoại tệ và tỷ giá');
  const note = `${amt.toLocaleString('vi-VN')} ${code} × ${rate.toLocaleString('vi-VN')}`;
  return { ...p, amount: rnd(amt * rate), note: p.note ? `${p.note} (${note})` : note };
}

export function create_payment(p) {
  const b = p.book_id;
  // Quyền "Thu tiền khách trên đơn / hóa đơn": chỉ phiếu thu tiền khách gắn vào đơn / hóa đơn (không xem, không lập phiếu khác của sổ quỹ)
  if (!can(b, 'thu_chi')) {
    requirePerm(b, 'thu_tien');
    if (p.kind !== 'thu_khach') fail('Bạn chỉ được thu tiền khách hàng trên đơn / hóa đơn');
    const al = Array.isArray(p.allocations) ? p.allocations : [];
    if (!al.length || al.some((a) => !['don_ban', 'hoa_don', 'no_dau_ky'].includes(a.doc_type))) fail('Chọn đơn / hóa đơn cần thu tiền');
  }
  requirePerm(b, 'thu_tien');
  if (['gop_von', 'rut_von', 'chuyen_quy'].includes(p.kind)) requirePerm(b, 'owner');
  return once(p, b, 'create_payment', () => { checkTxnDate(b, 'thu_chi', asDate(p.date) || today()); return doPayment(b, withFx(b, p)); });
}

// Sửa phiếu thu / chi: giữ mã phiếu, ghi lại ngày, số tiền, quỹ, đối tượng, nội dung và phần trả cho từng chứng từ.
// Quỹ, công nợ, tiền trả trước tính lại như khi hủy phiếu rồi lập phiếu mới (cùng kiểm tra), lịch sử sửa lưu vào phiếu.
const PAY_FIELDS = [['pay_date', 'Ngày'], ['amount', 'Số tiền', vnd], ['fee', 'Phí sàn', vnd], ['fund_id', 'Quỹ'], ['to_fund_id', 'Sang quỹ'], ['party_id', 'Đối tượng'],
  ['method', 'Hình thức'], ['note', 'Nội dung'], ['ref_no', 'Mã giao dịch']];
export function paySnapshot(id) {
  const x = one(`select p.*, f.name as fund_name, tf.name as to_fund_name, coalesce(c.name, s.name) as party_name from payments p join funds f on f.id = p.fund_id
    left join funds tf on tf.id = p.to_fund_id left join customers c on p.party_type = 'kh' and c.id = p.party_id
    left join suppliers s on p.party_type = 'ncc' and s.id = p.party_id where p.id = ?`, id);
  const allocs = json(one(`select allocations from v_payments where id = ?`, id)?.allocations, []) || [];
  return { ...x, alloc_text: allocs.map((a) => `${a.doc_code} ${vnd(a.amount)}`).sort().join(', ') || 'trả trước' };
}
function payChanges(a, b) {
  const show = (r, k, f) => (k === 'fund_id' ? r.fund_name : k === 'to_fund_id' ? r.to_fund_name : k === 'party_id' ? r.party_name : f ? f(r[k] ?? 0) : r[k]) || 'trống';
  const out = PAY_FIELDS.filter(([k]) => (a[k] ?? null) !== (b[k] ?? null)).map(([k, l, f]) => `${l}: ${show(a, k, f)} → ${show(b, k, f)}`);
  if (a.alloc_text !== b.alloc_text) out.push(`Trả cho: ${a.alloc_text} → ${b.alloc_text}`);
  return out;
}

export function update_payment(p) {
  const pay = one(`select * from payments where id = ?`, p.id);
  if (!pay) fail('Không tìm thấy phiếu');
  const b = pay.book_id;
  requirePerm(b, 'thu_chi');
  if (['gop_von', 'rut_von', 'chuyen_quy'].includes(pay.kind)) requirePerm(b, 'owner');
  if (pay.voided) fail(`Phiếu ${pay.code} đã hủy — không sửa được`);
  const d = asDate(p.date) || pay.pay_date;
  checkDate(b, pay.pay_date);
  checkTxnDate(b, 'thu_chi', d, pay.pay_date);
  // Phiếu sinh ra từ giao dịch ngân hàng / đối soát COD: số tiền, phí, quỹ, ngày phải khớp chứng từ gốc
  const bank = one(`select 1 from bank_txns where book_id = ? and exists (select 1 from json_each(payment_ids) where value = ?)`, b, pay.id);
  const cod = one(`select 1 from shipments where book_id = ? and exists (select 1 from json_each(cod_payment_ids) where value = ?)`, b, pay.id);
  if (bank || cod) {
    const amt = rnd(num(p.amount)); const src = bank ? 'giao dịch ngân hàng' : 'đối soát tiền thu hộ (COD)';
    if (amt !== pay.amount || (p.fund_id ?? pay.fund_id) !== pay.fund_id || d !== pay.pay_date || (rnd(num(p.fee)) ?? 0) !== pay.fee) {
      fail(`Phiếu ${pay.code} ghi từ ${src} — không đổi được số tiền, phí, quỹ hay ngày. Chỉ sửa đối tượng, nội dung và phần trả cho chứng từ; ghi sai thì hủy phiếu.`);
    }
  }
  const before = paySnapshot(pay.id);
  doPayment(b, { ...p, kind: pay.kind, date: d, fund_id: p.fund_id ?? pay.fund_id }, pay);
  const changes = logPayEdit(pay, before, p.reason);
  return { id: pay.id, code: pay.code, changes };
}

// Ghi lịch sử sửa phiếu: so ảnh chụp trước khi sửa (paySnapshot) với hiện tại
export function logPayEdit(pay, before, reason) {
  const changes = payChanges(before, paySnapshot(pay.id));
  if (changes.length) {
    const log = json(one(`select edit_log from payments where id = ?`, pay.id)?.edit_log, []);
    const by = one(`select coalesce(m.display_name, u.name, u.email) as n from users u left join book_members m on m.user_id = u.id and m.book_id = ? where u.id = ?`, pay.book_id, ctx.uid)?.n;
    log.push({ at: nowIso(), by: ctx.uid, by_name: by || null, changes, reason: trimNz(reason) });
    run(`update payments set edit_log = ? where id = ?`, JSON.stringify(log), pay.id);
  }
  return changes;
}

export function void_payment(p) {
  const pay = one(`select * from payments where id = ?`, p.id);
  if (!pay) fail('Không tìm thấy phiếu');
  requirePerm(pay.book_id, 'owner');
  if (pay.voided) return { ok: true };
  checkDate(pay.book_id, pay.pay_date);
  run(`update payments set voided = 1, void_reason = ?, voided_at = ? where id = ?`, trimNz(p.reason), nowIso(), pay.id);
  for (const a of all(`select doc_id, amount from payment_allocations where payment_id = ? and doc_type = 'don_ban'`, pay.id)) {
    logOrder(a.doc_id, 'huy_phieu', `Hủy phiếu ${pay.code} (${vnd(a.amount)})`, trimNz(p.reason) ? [`Lý do: ${p.reason}`] : []);
  }
  run(`update expenses set voided = 1, void_reason = ? where settled_payment_id = ?`, 'Hủy theo phiếu ' + pay.code, pay.id);
  // Giao dịch ngân hàng: khi mọi phiếu thu sinh ra từ nó đều đã hủy → chờ ghi lại
  for (const t of all(`select * from bank_txns where exists (select 1 from json_each(payment_ids) where value = ?)`, pay.id)) {
    const ids = json(t.payment_ids, []);
    if (!one(`select 1 from payments where id in (select value from json_each(?)) and voided = 0`, JSON.stringify(ids))) {
      run(`update bank_txns set status = 'cho_xu_ly', payment_ids = '[]', order_id = null, handled_by = null, handled_at = null, match_note = ? where id = ?`,
        `Phiếu thu ${pay.code} đã hủy — giao dịch chờ ghi lại`, t.id);
    }
  }
  // Vận đơn đã đối soát COD bằng phiếu này → hãng coi như vẫn đang giữ tiền
  for (const s of all(`select * from shipments where exists (select 1 from json_each(cod_payment_ids) where value = ?)`, pay.id)) {
    const rest = json(s.cod_payment_ids, []).filter((x) => x !== pay.id);
    run(`update shipments set cod_payment_ids = ?, cod_status = ?, cod_settled_at = ?, updated_at = ? where id = ?`,
      rest, rest.length ? s.cod_status : 'spx_dang_giu', rest.length ? s.cod_settled_at : null, nowIso(), s.id);
  }
  return { ok: true };
}

// ---------- CHIA CHI PHÍ CHO CÁC THƯƠNG HIỆU ----------
// split = [{book_id, pct}] (tổng 100%). Sổ trả tiền giữ khoản gốc đủ số tiền (quỹ, công nợ) nhưng lãi lỗ chỉ tính phần của mình;
// mỗi thương hiệu khác nhận 1 khoản "phần chia" đã trả (không động tới quỹ của sổ đó) để lãi lỗ từng thương hiệu đúng.
// Trả null khi không chia (rỗng hoặc 100% cho chính sổ trả tiền).
export function normSplit(b, split, amt) {
  const list = (Array.isArray(split) ? split : []).map((x) => ({ book_id: nz(x?.book_id), pct: Math.round((num(x?.pct) ?? 0) * 100) / 100 }))
    .filter((x) => x.book_id && x.pct > 0);
  if (!list.length || (list.length === 1 && list[0].book_id === b)) return null;
  if (new Set(list.map((x) => x.book_id)).size !== list.length) fail('Mỗi thương hiệu chỉ chọn 1 lần khi phân bổ chi phí');
  const sum = list.reduce((s, x) => s + x.pct, 0);
  if (Math.abs(sum - 100) > 0.01) fail(`Tỷ lệ phân bổ cho các thương hiệu phải cộng đủ 100% (đang ${Math.round(sum * 100) / 100}%)`);
  const demo = one(`select is_demo from books where id = ?`, b)?.is_demo;
  for (const x of list) {
    const bk = one(`select is_demo from books where id = ?`, x.book_id);
    if (!bk || bk.is_demo !== demo) fail('Thương hiệu phân bổ không hợp lệ');
    if (ctx.uid && x.book_id !== b) requirePerm(x.book_id, 'chi_phi');
  }
  // Làm tròn từng phần tới đồng; phần cuối nhận số lẻ để cộng lại đúng tổng
  let left = amt;
  return list.map((x, i) => {
    const a = i === list.length - 1 ? left : Math.round((amt * x.pct) / 100);
    left -= a;
    return { ...x, amount: a };
  });
}

// Ghi lại các phần chia của khoản gốc e (xóa phần chia cũ rồi tạo lại theo tỷ lệ mới)
function writeSplit(b, e, parts) {
  run(`delete from expenses where split_of = ?`, e.id);
  if (!parts) { run(`update expenses set pl_amount = null, split = null where id = ?`, e.id); return; }
  const src = one(`select short_name from books where id = ?`, b)?.short_name;
  const saved = parts.map((x) => {
    if (x.book_id === b || !(x.amount > 0)) return { ...x, expense_id: x.book_id === b ? e.id : null };
    checkDate(x.book_id, e.exp_date);
    const s = insertExpense(x.book_id, { exp_date: e.exp_date, category: e.category, expense_group: e.expense_group, alloc_months: e.alloc_months,
      description: `${e.description ? e.description + ' · ' : ''}${x.pct}% phân bổ từ ${src} ${e.code}`, amount: x.amount, split_of: e.id, note: e.note });
    return { ...x, expense_id: s.id };
  });
  run(`update expenses set pl_amount = ?, split = ? where id = ?`, parts.find((x) => x.book_id === b)?.amount ?? 0, JSON.stringify(saved), e.id);
}

// ---------- CHI PHÍ ----------
export function save_expense(p) {
  const b = p.book_id;
  requirePerm(b, 'chi_phi');
  return once(p, b, 'save_expense', () => writeExpense(b, p));
}

// Ghi / sửa 1 khoản chi phí (dùng chung cho form và chi phí định kỳ). Chi phí định kỳ chạy theo lịch không có người dùng → bỏ qua kiểm tra quyền.
export function writeExpense(b, p) {
  {
    const amt = rnd(num(p.amount));
    if (amt == null || amt <= 0) fail('Số tiền chi phí phải lớn hơn 0');
    if (!trimNz(p.category)) fail('Chọn khoản mục chi phí');
    const am = int(p.alloc_months) ?? 1;
    if (am < 1 || am > 60) fail('Số tháng phân bổ từ 1 đến 60');
    const d = asDate(p.date) || today();
    checkDate(b, d);
    const sid = nz(p.supplier_id); const eid = nz(p.id); const grp = trimNz(p.expense_group); const inv = trimNz(p.invoice_no);
    // Mua dịch vụ: khoản chi phí mua của nhà cung cấp, ghi vào công nợ phải trả nhà cung cấp đó
    if (p.service && !sid) fail('Chọn nhà cung cấp dịch vụ');
    if (sid && !one(`select 1 from suppliers where id = ? and book_id = ?`, sid, b)) fail('Không tìm thấy nhà cung cấp');
    const parts = normSplit(b, p.split, amt);
    let e;
    if (!eid) {
      e = insertExpense(b, { exp_date: d, category: trimNz(p.category), expense_group: grp, alloc_months: am, description: p.description ?? null,
        amount: amt, supplier_id: sid, invoice_no: inv, note: p.note ?? null, recur_id: nz(p.recur_id), recur_month: nz(p.recur_month) }, p.service ? 'DV' : 'CP');
    } else {
      e = one(`select * from expenses where id = ? and book_id = ?`, eid, b);
      if (!e) fail('Không tìm thấy khoản chi phí');
      if (e.split_of) fail('Khoản này là phần chia từ thương hiệu khác — hãy sửa ở khoản gốc');
      if (e.voided || e.settled_payment_id) fail('Không thể sửa khoản chi phí này');
      if (one(`select 1 from v_alloc_signed where doc_id = ?`, e.id)) fail('Chi phí đã thanh toán — hãy hủy phiếu chi trước khi sửa');
      checkDate(b, e.exp_date);
      run(`update expenses set exp_date = ?, category = ?, expense_group = ?, alloc_months = ?, description = ?, amount = ?, supplier_id = ?, invoice_no = ?, note = ? where id = ?`,
        d, trimNz(p.category), grp || expenseGroupOf(b, p.category), am, p.description ?? null, amt, sid, inv, p.note ?? null, e.id);
      e = one(`select * from expenses where id = ?`, e.id);
    }
    writeSplit(b, e, parts);
    let pay = null;
    if (nz(p.pay_now?.fund_id)) {
      if (ctx.uid) requirePerm(b, 'thu_chi');
      // Trả ngay một phần (chỉ khi có nhà cung cấp để ghi phần còn nợ) hoặc toàn bộ
      const pa = sid && p.pay_now.amount != null ? rnd(num(p.pay_now.amount)) : amt;
      if (!(pa > 0) || pa > amt) fail('Số tiền trả ngay phải lớn hơn 0 và không quá số cần thanh toán');
      pay = doPayment(b, { kind: sid ? 'tra_ncc' : 'chi_phi', date: d, fund_id: p.pay_now.fund_id, party_id: sid, amount: pa, method: p.pay_now.method,
        note: 'Trả chi phí ' + e.code + (e.description != null ? ' – ' + e.description : ''),
        allocations: [{ doc_type: 'chi_phi', doc_id: e.id, amount: pa }] });
    }
    return { id: e.id, code: e.code, payment_code: pay?.code ?? null, expense_group: e.expense_group, split: parts?.length ?? 0 };
  }
}

// Dự kiến (ngân sách) chi phí theo nhóm từng tháng: settings.expense_budgets = { 'YYYY-MM': { <nhóm>: số tiền } }
// p = { book_id, month: 'YYYY-MM', group, amount } — amount trống = xóa dự kiến của nhóm đó
export function save_expense_budget(p) {
  const b = p.book_id;
  requirePerm(b, 'chi_phi');
  const month = String(p.month ?? '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail('Tháng không hợp lệ');
  const group = trimNz(p.group);
  if (!group || group.length > 80) fail('Chọn nhóm chi phí');
  const amt = p.amount === null || p.amount === undefined || p.amount === '' ? null : rnd(num(p.amount));
  if (amt !== null && !(amt >= 0 && amt <= 1e13)) fail('Số tiền dự kiến không hợp lệ');
  const cur = bookSettings(b);
  const all = cur.expense_budgets && typeof cur.expense_budgets === 'object' ? { ...cur.expense_budgets } : {};
  const m = { ...(all[month] || {}) };
  if (amt === null) delete m[group]; else m[group] = amt;
  if (Object.keys(m).length) all[month] = m; else delete all[month];
  run(`update books set settings = ? where id = ?`, { ...cur, expense_budgets: all }, b);
  return { month, budget: m };
}

export function void_expense(p) {
  const e = one(`select * from expenses where id = ?`, p.id);
  if (!e) fail('Không tìm thấy chi phí');
  requirePerm(e.book_id, 'owner');
  if (e.split_of) fail('Khoản này là phần chia từ thương hiệu khác — hãy hủy ở khoản gốc');
  if (e.settled_payment_id) fail('Phí sàn này gắn với phiếu thu — hãy hủy phiếu thu');
  if (one(`select 1 from v_alloc_signed where doc_id = ?`, e.id)) fail('Chi phí đã thanh toán — hãy hủy phiếu chi trước');
  checkDate(e.book_id, e.exp_date);
  run(`update expenses set voided = 1, void_reason = ? where id = ? or split_of = ?`, trimNz(p.reason), e.id, e.id);
  return { ok: true };
}

// Đổi khách / nhà cung cấp của một chứng từ: các phiếu thu chi gắn với chứng từ chuyển sang đối tượng mới. Phiếu còn gắn
// chứng từ khác (hoặc còn tiền trả trước) thì tách riêng phần của chứng từ này thành phiếu mới cùng ngày, cùng quỹ.
// who: 'khách' | 'nhà cung cấp' (chỉ để ghi lời nhắn). Trả về các dòng mô tả để báo người dùng.
export function moveDocPayments(b, docType, docId, docCode, newParty, who) {
  const notes = [];
  const allocs = all(`select a.id as alloc_id, a.amount as alloc_amount, x.* from payment_allocations a join payments x on x.id = a.payment_id
    where a.doc_type = ? and a.doc_id = ? and x.voided = 0 order by x.pay_date, x.created_at`, docType, docId);
  for (const a of allocs) {
    checkDate(b, a.pay_date);
    if (a.amount - a.alloc_amount <= 0.0001) {
      run(`update payments set party_id = ? where id = ?`, newParty, a.id);
      notes.push(`Phiếu ${a.code} (${vnd(a.amount)}) chuyển sang ${who} mới`);
      continue;
    }
    const keepFee = a.fee < a.amount - a.alloc_amount;
    const code = nextCode(b, a.direction === 'chi' ? 'PC' : 'PT'); const pid = uuid();
    insert('payments', { id: pid, book_id: b, code, pay_date: a.pay_date, kind: a.kind, direction: a.direction, fund_id: a.fund_id, to_fund_id: null,
      party_type: a.party_type, party_id: newParty, amount: a.alloc_amount, fee: keepFee ? 0 : a.fee, method: a.method,
      note: `Tách từ phiếu ${a.code} khi đổi ${who} của ${docCode}`, ref_no: a.ref_no, created_by: ctx.uid, created_at: nowIso() });
    run(`update payments set amount = amount - ?, fee = ? where id = ?`, a.alloc_amount, keepFee ? a.fee : 0, a.id);
    run(`update payment_allocations set payment_id = ? where id = ?`, pid, a.alloc_id);
    notes.push(`Tách ${vnd(a.alloc_amount)} từ phiếu ${a.code} thành phiếu ${code} của ${who} mới`);
  }
  return notes;
}
