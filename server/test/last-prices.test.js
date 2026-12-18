// Kiểm thử giá lần trước theo khách: lên đơn mới cho khách quen thì lấy lại giá lần gần nhất đã bán — chạy: node test/last-prices.test.js
import { freshDb, makeApi, suite, finish, rid, daysAgo as D } from './harness.js';

freshDb();
const api = makeApi();
const { G, C } = suite();

const owner = await api.user('chu@gomsu.vn');
api.as(owner);
const books = await api.call('bootstrap');
const TH = books.find((b) => b.short_name === 'TH').id;
await api.call('import_products', { book_id: TH, request_id: rid(), opening_date: D(30), rows: [
  { sku: 'BINH', name: 'Bình gốm', unit: 'Cái', cost: 500, price1: 1000, qty: 100 },
  { sku: 'LO', name: 'Lọ hoa', unit: 'Cái', cost: 200, price1: 400, qty: 100 }] });
const P = (await api.one('products', TH, [['sku', 'eq', 'BINH']])).id;
const Q = (await api.one('products', TH, [['sku', 'eq', 'LO']])).id;
const A = (await api.call('save_party', { book_id: TH, type: 'kh', name: 'Chị Lan' })).id;
const B = (await api.call('save_party', { book_id: TH, type: 'kh', name: 'Anh Minh' })).id;
const KL = (await api.one('customers', TH, [['code', 'eq', 'KL']]))?.id;
const sale = async (cust, date, ls) => (await api.call('save_sales_order', { book_id: TH, request_id: rid(), customer_id: cust, kind: 'ban_san', order_date: date, lines: ls })).id;
const last = async (cust, extra = {}) => Object.fromEntries((await api.call('last_prices', { customer_id: cust, ...extra })).map((r) => [r.product_id, r]));

G('Lấy giá lần gần nhất theo từng mặt hàng của đúng khách');
await sale(A, D(10), [{ product_id: P, qty: 1, unit_price: 900 }, { product_id: Q, qty: 1, unit_price: 350, discount_pct: 5 }]);
const o2 = await sale(A, D(2), [{ product_id: P, qty: 2, unit_price: 950 }]);
await sale(B, D(1), [{ product_id: P, qty: 1, unit_price: 800 }]);
let m = await last(A);
C('Bình gốm: giá đơn mới nhất của chị Lan', m[P]?.unit_price, 950);
C('Lọ hoa: giá lần duy nhất', m[Q]?.unit_price, 350);
C('Lọ hoa: giữ chiết khấu lần trước', m[Q]?.discount_pct, 5);
C('Không lẫn giá của khách khác', (await last(B))[P]?.unit_price, 800);

G('Đơn đã hủy không tính; sửa chính đơn đó thì bỏ qua đơn đó');
C('Bỏ qua đơn đang sửa', (await last(A, { except_order_id: o2 }))[P]?.unit_price, 900);
await api.call('cancel_sales_order', { book_id: TH, request_id: rid(), id: o2, reason: 'thử' });
m = await last(A);
C('Đơn hủy không còn là giá gần nhất', m[P]?.unit_price, 900);

G('Khách lẻ không lấy giá lần trước');
if (KL) { await sale(KL, D(0), [{ product_id: P, qty: 1, unit_price: 1200 }]); C('Khách lẻ: trống', (await api.call('last_prices', { customer_id: KL })).length, 0); }
else C('Có khách lẻ KL', !!KL, true);

finish('Giá lần trước theo khách');
