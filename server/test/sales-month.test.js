// Kiểm thử Báo cáo tháng (Báo cáo → Báo cáo tháng): dòng hàng theo lần giao, cước vận chuyển, khách đã thanh toán chưa (tự tính + chọn tay),
// đơn vị vận chuyển / đã trả cước chọn tay, thêm đơn vị mới, quyền
import { freshDb, makeApi, suite, finish, rid, TODAY } from './harness.js';

const { G, C, E } = suite();
freshDb();
const api = makeApi();
const owner = await api.user('chu@gomsu.vn');
api.as(owner);
const books = await api.call('bootstrap');
const TH = books.find((b) => b.short_name === 'TH').id;
const d = TODAY(); const year = Number(d.slice(0, 4));
const A = (await api.call('save_party', { book_id: TH, type: 'kh', name: 'Chú Dũng' })).id;
const B = (await api.call('save_party', { book_id: TH, type: 'kh', name: 'Chị Hảo' })).id;
const sp = (await api.call('save_product', { book_id: TH, name: 'Ngói âm 27', unit: 'Viên', price1: 16000 })).id;
await api.call('adjust_stock', { book_id: TH, date: d, reason: 'dau_ky', lines: [{ product_id: sp, qty_delta: 1000, unit_cost: 10000 }] });
const sell = async (cust, n, fee) => {
  const o = await api.call('save_sales_order', { book_id: TH, customer_id: cust, status: 'xac_nhan', lines: [{ product_id: sp, qty: n, unit_price: 16000 }] });
  const line = (await api.q('sales_order_lines', TH, [['order_id', 'eq', o.id]]))[0];
  await api.call('deliver', { order_id: o.id, request_id: rid(), date: d, shipping_fee: fee, lines: [{ order_line_id: line.id, qty: n }] });
  return o;
};
await sell(A, 100, 300000);
await sell(B, 50, 0);
const fund = (await api.q('funds', TH))[0].id;
await api.call('create_payment', { book_id: TH, request_id: rid(), kind: 'thu_khach', date: d, fund_id: fund, party_id: A, amount: 1900000, auto_allocate: true });

G('Dòng hàng theo lần giao');
let r = await api.call('rpt_sales_month', { book_id: TH, year });
C('Hai lần giao, đủ dòng hàng', r.lines.map((l) => [l.customer_name, l.qty, l.price, l.amount]), [['Chú Dũng', 100, 16000, 1600000], ['Chị Hảo', 50, 16000, 800000]]);
const [ga, gb] = r.lines.map((l) => r.groups[l.delivery_id]);
C('Cước vận chuyển theo phí trên hóa đơn', [ga.ship, gb.ship], [300000, 0]);
C('Khách trả đủ: theo quỹ nhận tiền; chưa trả: Chưa TT', [ga.pay_auto, gb.pay_auto, ga.debt, gb.debt], ['TT TM', 'Chưa TT', 0, 800000]);
C('Tiền về đâu theo phiếu thu của đơn', ga.funds.length, 1);
C('Danh sách đơn vị vận chuyển mặc định', r.carrier_options.slice(0, 2), ['Xe nhà', 'Shopee Express']);

G('Chọn tay vận chuyển và tình trạng TT');
const dA = r.lines[0].delivery_id; const dB = r.lines[1].delivery_id;
await api.call('set_ship_info', { book_id: TH, delivery_ids: [dA], carrier: 'Viettel Post', paid: 'chua' });
await api.call('set_sale_pay_status', { book_id: TH, delivery_ids: [dB], status: 'CK Công ty' });
const add = await api.call('set_ship_info', { book_id: TH, add_option: 'Xe anh Tuấn' });
await api.call('set_ship_info', { book_id: TH, add_option: 'xe anh tuấn' });
r = await api.call('rpt_sales_month', { book_id: TH, year });
C('Lưu đơn vị và đã trả cước', [r.groups[dA].carrier, r.groups[dA].ship_paid], ['Viettel Post', 'chua']);
C('Lưu tình trạng TT chọn tay', [r.groups[dB].pay_status, r.pay_options.length], ['CK Công ty', 6]);
C('Thêm đơn vị mới (không trùng)', [add.options.filter((x) => /tuấn/i.test(x)).length, r.carrier_options.includes('Xe anh Tuấn')], [1, true]);
await api.call('set_ship_info', { book_id: TH, delivery_ids: [dA], paid: null });
r = await api.call('rpt_supplier_buys', { book_id: TH, year });
C('Sổ công nợ có danh sách đơn vị vận chuyển', r.carrier_options.includes('Viettel Post'), true);
r = await api.call('rpt_sales_month', { book_id: TH, year });
C('Bỏ chọn đã trả cước, giữ đơn vị', [r.groups[dA].carrier, r.groups[dA].ship_paid], ['Viettel Post', null]);
await E('Tình trạng lạ bị chặn', () => api.call('set_ship_info', { book_id: TH, delivery_ids: [dA], paid: 'x' }), 'không hợp lệ');
await E('Phiếu giao lạ bị chặn', () => api.call('set_sale_pay_status', { book_id: TH, delivery_ids: ['khong-co'], status: 'TT TM' }), 'không thuộc sổ');

G('Quyền');
await api.user('nv@gomsu.vn');
await api.call('upsert_member', { book_id: TH, email: 'nv@gomsu.vn', role: 'staff', perms: { xem_bao_cao: false, ban_hang: false } });
api.as(await api.user('nv@gomsu.vn'));
await E('Không có quyền xem báo cáo bị chặn', () => api.call('rpt_sales_month', { book_id: TH, year }), 'quyền');
await E('Không có quyền bán hàng không sửa được', () => api.call('set_sale_pay_status', { book_id: TH, delivery_ids: [dA], status: 'TT TM' }), 'quyền');

finish('Báo cáo tháng (bán hàng)');

