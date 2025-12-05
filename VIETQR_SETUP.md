# Hướng dẫn cấu hình VietQR

## Tổng quan

Tính năng VietQR cho phép tạo mã QR thanh toán động với số tiền và mã đơn hàng tự động. Mã QR sẽ tự động điền thông tin chuyển khoản khi khách hàng quét.

## Ưu điểm

✅ **QR Code động**: Tự động tạo theo số tiền và mã đơn hàng  
✅ **Miễn phí**: Không cần đăng ký API key  
✅ **Dễ tích hợp**: Chỉ cần URL  
✅ **Tự động điền**: Số tiền, nội dung chuyển khoản  
✅ **Hỗ trợ nhiều ngân hàng**: MB, VCB, ACB, TPB, Techcombank, BIDV, v.v.

## Cấu hình

### Bước 1: Thêm biến môi trường vào `.env`

Thêm các dòng sau vào file `.env`:

```env
# VietQR Configuration
VIETQR_BANK_ID=MB                    # Mã ngân hàng (MB, VCB, ACB, TPB, TCB, BIDV, etc.)
VIETQR_ACCOUNT_NO=0000123456789      # Số tài khoản (không có dấu gạch ngang)
VIETQR_ACCOUNT_NAME=NGUYEN VAN A      # Tên chủ tài khoản (Viết hoa, không dấu)
VIETQR_TEMPLATE=compact              # Giao diện QR (compact, qr_only, print)
```

### Bước 2: Mã ngân hàng phổ biến

| Ngân hàng | Mã (BANK_ID) |
|-----------|--------------|
| MB Bank | `MB` |
| Vietcombank | `VCB` |
| ACB | `ACB` |
| TPBank | `TPB` |
| Techcombank | `TCB` |
| BIDV | `BIDV` |
| Agribank | `VBA` |
| Vietinbank | `CTG` |
| MBBank | `MB` |

Xem danh sách đầy đủ tại: https://vietqr.io/

### Bước 3: Cấu hình trên Vercel (nếu deploy)

1. Vào **Vercel Dashboard** → **Project** → **Settings** → **Environment Variables**
2. Thêm các biến:
   - `VIETQR_BANK_ID`
   - `VIETQR_ACCOUNT_NO`
   - `VIETQR_ACCOUNT_NAME`
   - `VIETQR_TEMPLATE` (tùy chọn, mặc định: `compact`)

3. **Redeploy** project để áp dụng thay đổi

## Cách hoạt động

### 1. Khi nhân viên xuất hàng:

1. Chọn sản phẩm và số lượng
2. Chọn phương thức thanh toán **QR Code**
3. Hệ thống tự động:
   - Tạo mã QR động với số tiền chính xác
   - Thêm mã đơn hàng vào nội dung chuyển khoản
   - Hiển thị mã QR cho khách hàng

### 2. Khi khách hàng quét mã QR:

- Ứng dụng ngân hàng tự động điền:
  - **Số tiền**: Chính xác số tiền cần thanh toán
  - **Số tài khoản**: Tài khoản của shop
  - **Nội dung**: `THANHTOAN[ORDER_NUMBER]`

## API Endpoint

### POST `/api/payment/generate-qr`

**Request:**
```json
{
  "amount": 150000,
  "orderId": "ORD-20241201-000001"
}
```

**Response:**
```json
{
  "success": true,
  "message": "Tạo mã QR thành công",
  "data": {
    "orderId": "ORD-20241201-000001",
    "amount": 150000,
    "qrUrl": "https://img.vietqr.io/image/MB-0000123456789-compact.png?amount=150000&addInfo=THANHTOANORD20241201000001&accountName=NGUYEN%20VAN%20A",
    "bankInfo": {
      "bankId": "MB",
      "accountNo": "0000123456789",
      "accountName": "NGUYEN VAN A"
    }
  }
}
```

## Lưu ý

⚠️ **Tên tài khoản**: Phải viết **KHÔNG DẤU** và **VIẾT HOA**  
⚠️ **Số tài khoản**: Không có dấu gạch ngang hoặc khoảng trắng  
⚠️ **Nội dung chuyển khoản**: Tự động bỏ dấu và viết hoa  
⚠️ **Fallback**: Nếu VietQR không hoạt động, hệ thống sẽ dùng QR tĩnh từ cài đặt

## Troubleshooting

### Lỗi: "Chưa cấu hình thông tin ngân hàng"

**Nguyên nhân**: Thiếu biến môi trường  
**Giải pháp**: Thêm các biến `VIETQR_*` vào `.env` hoặc Vercel Environment Variables

### Mã QR không hiển thị

**Nguyên nhân**: 
- Thông tin ngân hàng sai
- VietQR.io tạm thời không khả dụng

**Giải pháp**: 
- Kiểm tra lại `VIETQR_BANK_ID`, `VIETQR_ACCOUNT_NO`
- Hệ thống sẽ tự động fallback về QR tĩnh

### Nội dung chuyển khoản bị lỗi

**Nguyên nhân**: Tên tài khoản có dấu  
**Giải pháp**: Đảm bảo `VIETQR_ACCOUNT_NAME` viết **KHÔNG DẤU** và **VIẾT HOA**

## So sánh với QR tĩnh

| Tính năng | QR Tĩnh | VietQR (Động) |
|-----------|---------|---------------|
| Số tiền | ❌ Không có | ✅ Tự động |
| Mã đơn hàng | ❌ Không có | ✅ Tự động |
| Cấu hình | Upload ảnh | Cấu hình .env |
| Chi phí | Miễn phí | Miễn phí |
| Phụ thuộc | Không | VietQR.io |

## Kết luận

VietQR là giải pháp tốt cho thanh toán QR Code động, đặc biệt phù hợp khi:
- Cần mã QR với số tiền chính xác
- Cần theo dõi đơn hàng qua nội dung chuyển khoản
- Muốn tự động hóa quy trình thanh toán

Hệ thống hiện tại hỗ trợ **cả hai phương án**:
- **VietQR (Động)**: Tự động tạo khi chọn QR Code
- **QR Tĩnh**: Dự phòng nếu VietQR không khả dụng

