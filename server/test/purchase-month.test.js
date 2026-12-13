// Kiểm thử Báo cáo tháng (mua hàng): dòng hàng nhập của mọi NCC theo lần nhập, tình trạng TT tự tính theo tiền đã trả (cũ trước),
// trả hàng theo NCC, khoản trả tiền NCC (TK công ty trừ 8%) và liên kết sang Sổ công nợ của NCC
import { freshDb, makeApi, suite, finish, rid, TODAY } from './harness.js';

const { G, C, E } = suite();
freshDb();
const api = makeApi();
const owner = await api.user('chu@gomsu.vn');
api.as(owner);
const books = await api.call('bootstrap');
const TH = books.find((b) => b.short_name === 'TH').id;
const d = TODAY(); const year = Number(d.slice(0, 4));
const X = (await api.call('save_party', { book_id: TH, type: 'ncc', name: 'Thanh Hải - Xưởng' })).id;
const Y = (await api.call('save_party', { book_id: TH, type: 'ncc', name: 'Đông Ký' })).id;
const A = (await api.call('save_product', { book_id: TH, name: 'Ngói âm 27', unit: 'Viên', price1: 16000 })).id;
const buy = (sid, qty, price) => api.call('save_purchase_order', { book_id: TH, request_id: rid(), mode: 'nhap', supplier_id: sid, order_date: d, receive_now: true, lines: [{ product_id: A, qty, unit_price: price }] });
await buy(X, 100, 10000);
await buy(X, 50, 10000);
await buy(Y, 10, 20000);
const cty = (await api.call('save_fund', { book_id: TH, name: 'TK Công ty' })).id;
// Trả tiền xưởng 1.000.000 thực trả (chuyển 1.080.000 từ TK công ty): đủ lần nhập đầu, chưa đủ lần sau
await api.call('create_payment', { book_id: TH, request_id: rid(), kind: 'tra_ncc', date: d, fund_id: cty, party_id: X, amount: 1000000,
  note: 'Đợt 1 (chuyển 1.080.000, tính 1.000.000 sau trừ 8%)' });
await api.call('supplier_return', { book_id: TH, request_id: rid(), supplier_id: Y, date: d, lines: [{ product_id: A, qty: 2, unit_price: 20000 }] });

G('Hàng nhập mọi nhà cung cấp');
const r = await api.call('rpt_purchase_month', { book_id: TH, year });
C('Ba lần nhập, có tên NCC', r.lines.map((l) => [l.supplier_name, l.qty, l.amount]), [['Thanh Hải - Xưởng', 100, 1000000], ['Thanh Hải - Xưởng', 50, 500000], ['Đông Ký', 10, 200000]]);
const st = r.lines.map((l) => r.groups[l.receipt_id].pay_auto);
C('Tình trạng TT tự tính: trả đủ lần cũ trước', st, ['da', 'chua', 'chua']);

G('Trả hàng và trả tiền theo NCC');
C('Trả hàng theo NCC', r.returns.map((x) => [x.supplier_name, x.qty, x.amount]), [['Đông Ký', 2, 40000]]);
C('Khoản trả tiền: số chuyển và thực trả', r.pays.map((x) => [x.supplier_name, x.fund, x.amount, x.paid, x.note]), [['Thanh Hải - Xưởng', 'TK Công ty', 1080000, 1000000, 'Đợt 1']]);
C('Còn nợ hiện tại của NCC', r.suppliers.filter((s) => s.balance).map((s) => [s.name, s.balance]).sort(), [['Thanh Hải - Xưởng', 500000], ['Đông Ký', 160000]].sort());
const sp = await api.call('rpt_supplier_pays', { book_id: TH, supplier_id: X, year });
C('Khoản trả tiền tự hiện ở Sổ công nợ của xưởng', sp.pays.map((x) => [x.amount, x.paid]), [[1080000, 1000000]]);

G('Khoản vay của nhà cung cấp');
const loan = await api.call('create_supplier_loan', { book_id: TH, supplier_id: Y, date: d, amount: 3000000, note: 'Vay xoay vốn' });
await api.call('save_opening_debt', { book_id: TH, party_type: 'ncc', party_id: X, amount: 700000, debt_date: d, note: 'Tiền vay T1 (sổ tay)' });
await api.call('save_opening_debt', { book_id: TH, party_type: 'ncc', party_id: X, amount: 100000, debt_date: d, note: 'Quảng cáo' });
const r2 = await api.call('rpt_purchase_month', { book_id: TH, year });
C('Khoản vay hiện trong báo cáo (kể cả ghi nợ có chữ vay)', r2.loans.map((x) => [x.supplier_name, x.amount, x.note, x.own]).sort(),
  [['Đông Ký', 3000000, 'Vay tiền: Vay xoay vốn', true], ['Thanh Hải - Xưởng', 700000, 'Tiền vay T1 (sổ tay)', false]].sort());
C('Khoản vay cộng vào công nợ NCC', r2.suppliers.find((x) => x.id === Y).balance, 3160000);
await E('Không vay số tiền 0', () => api.call('create_supplier_loan', { book_id: TH, supplier_id: Y, date: d, amount: 0 }), 'lớn hơn 0');
await api.call('update_supplier_loan', { book_id: TH, id: loan.id, date: d, amount: 2500000, note: 'Vay xoay vốn T1' });
const r2b = await api.call('rpt_purchase_month', { book_id: TH, year });
C('Sửa khoản vay: số tiền, ghi chú và công nợ đổi theo', [r2b.loans.find((x) => x.id === loan.id).amount, r2b.loans.find((x) => x.id === loan.id).note, r2b.suppliers.find((x) => x.id === Y).balance],
  [2500000, 'Vay tiền: Vay xoay vốn T1', 2660000]);
const xs = await api.call('rpt_supplier_extras', { book_id: TH, supplier_id: Y, year });
C('Khoản vay đã sửa hiện ở Chi phí khác của Sổ công nợ', xs.costs.filter((x) => x.adjust).map((x) => [x.code, x.amount]), [[loan.code, 2500000]]);
await E('Sửa khoản vay về 0 bị chặn', () => api.call('update_supplier_loan', { book_id: TH, id: loan.id, date: d, amount: 0 }), 'lớn hơn 0');
await api.call('delete_supplier_loan', { book_id: TH, id: loan.id });
const r3 = await api.call('rpt_purchase_month', { book_id: TH, year });
C('Xóa khoản vay: công nợ về như cũ', [r3.loans.length, r3.suppliers.find((x) => x.id === Y).balance], [1, 160000]);

G('Quyền');
await api.user('nv@gomsu.vn');
await api.call('upsert_member', { book_id: TH, email: 'nv@gomsu.vn', role: 'staff', perms: { xem_nhap_hang: false, nhap_hang: false } });
api.as(await api.user('nv@gomsu.vn'));
await E('Không có quyền thu chi không ghi được khoản vay', () => api.call('create_supplier_loan', { book_id: TH, supplier_id: Y, date: d, amount: 1000 }), 'quyền');
await E('Không có quyền xem nhập hàng bị chặn', () => api.call('rpt_purchase_month', { book_id: TH, year }), 'quyền');

finish('Báo cáo tháng (mua hàng)');
