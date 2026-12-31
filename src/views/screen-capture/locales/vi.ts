import type { CaptureMessages } from '../capture-localization'

export default {
  a11y: {
    toolbar: 'Công cụ chụp màn hình',
    annotationTools: 'Công cụ chú thích',
    history: 'Lịch sử',
    colors: 'Màu sắc',
    strokeWidth: 'Độ dày nét',
    actions: 'Thao tác ảnh chụp',
    capturedScreen: 'Màn hình đã chụp',
    annotations: 'Chú thích ảnh chụp màn hình',
    resizeSelection: 'Đổi kích thước vùng chọn {handle}',
    annotationText: 'Văn bản chú thích',
    color: 'Màu {color}',
    strokeWidthOption: 'Độ dày nét {width}',
  },
  instruction: { title: 'Chụp màn hình', select: 'Kéo chọn vùng hoặc nhấp vào cửa sổ' },
  tools: { select: 'Chọn / Di chuyển', rectangle: 'Hình chữ nhật', ellipse: 'Hình elip', arrow: 'Mũi tên', pen: 'Bút', text: 'Văn bản', mosaic: 'Khảm' },
  actions: { undo: 'Hoàn tác', redo: 'Làm lại', save: 'Lưu', cancel: 'Hủy', confirm: 'Xác nhận' },
  status: { saving: 'Đang lưu ảnh chụp…', copying: 'Đang sao chép ảnh chụp…', sending: 'Đang gửi ảnh chụp…', canceling: 'Đang hủy ảnh chụp…' },
  errors: {
    saveFailed: 'Không thể lưu ảnh chụp. Hãy thử lại.',
    copyFailed: 'Không thể sao chép ảnh chụp. Hãy thử lại.',
    sendFailed: 'Không thể gửi ảnh chụp. Hãy thử lại.',
    cancelFailed: 'Không thể hủy ảnh chụp. Hãy thử lại.',
  },
} satisfies CaptureMessages
