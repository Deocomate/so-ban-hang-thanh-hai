// Kiểm thử ô "Số ngày cần sản xuất" của đơn đặt hàng cá nhân: ô riêng, không nằm trong ô điều khoản giao nhận
import { suite, finish } from './harness.js';
import { cnTerms, cnTimeLine, currentInfo, editableFields, DDH_CN_GIAO_NHAN } from '../../web/src/lib/docs/model.js';

const { G, C } = suite();

G('Ô riêng cho số ngày');
C('Điều khoản giao nhận mặc định không còn dòng thời gian', /Thời gian nhận hàng/.test(DDH_CN_GIAO_NHAN), false);
C('Mặc định 20 ngày', cnTerms({}).days, '20');
C('Dòng in theo số ngày', cnTimeLine('25'), '- Thời gian nhận hàng: 25 ngày kể từ ngày nhận đặt cọc.');
C('Để trống thì in chỗ chấm', cnTimeLine(''), '- Thời gian nhận hàng: ........ ngày kể từ ngày nhận đặt cọc.');
C('Hộp in có ô số ngày', editableFields('don_dat_hang_cn', { kind: 'order', o: {}, lines: [], prods: {} }, {}).some((f) => f.key === 'cn_so_ngay'), true);

G('Đơn lưu trước khi có ô riêng');
const old = { cn_giao_nhan: '- Bên B bốc hàng.\n- Thời gian nhận hàng: 30 ngày kể từ ngày nhận đặt cọc.\n- Ý khác.' };
C('Tách số ngày cũ', cnTerms(old), { rest: '- Bên B bốc hàng.\n- Ý khác.', days: '30' });
C('Hộp in hiện số ngày ở ô riêng', currentInfo('don_dat_hang_cn', { kind: 'order', orderInfo: old }).cn_so_ngay, '30');
C('Đã có ô riêng thì theo ô riêng', cnTerms({ ...old, cn_so_ngay: '15' }).days, '15');
C('Xóa dòng thời gian khỏi điều khoản cũ thì không bịa số', cnTerms({ cn_giao_nhan: '- Bên B bốc hàng.' }).days, '20');

finish('Số ngày sản xuất đơn đặt hàng cá nhân');
