import type { CaptureMessages } from '../capture-localization'

export default {
  a11y: {
    toolbar: 'Ekran yakalama araçları',
    annotationTools: 'Açıklama araçları',
    history: 'Geçmiş',
    colors: 'Renkler',
    strokeWidth: 'Çizgi kalınlığı',
    actions: 'Yakalama eylemleri',
    capturedScreen: 'Yakalanan ekran',
    annotations: 'Ekran görüntüsü açıklamaları',
    resizeSelection: 'Seçimi yeniden boyutlandır {handle}',
    annotationText: 'Açıklama metni',
    color: 'Renk {color}',
    strokeWidthOption: 'Çizgi kalınlığı {width}',
  },
  instruction: { title: 'Ekran görüntüsü', select: 'Bir alanı sürükleyin veya bir pencereye tıklayın' },
  tools: { select: 'Seç / Taşı', rectangle: 'Dikdörtgen', ellipse: 'Elips', arrow: 'Ok', pen: 'Kalem', text: 'Metin', mosaic: 'Mozaik' },
  actions: { undo: 'Geri al', redo: 'Yinele', save: 'Kaydet', cancel: 'İptal', confirm: 'Onayla' },
  status: { saving: 'Görüntü kaydediliyor…', copying: 'Görüntü kopyalanıyor…', sending: 'Görüntü gönderiliyor…', canceling: 'Görüntü iptal ediliyor…' },
  errors: {
    saveFailed: 'Görüntü kaydedilemedi. Tekrar deneyin.',
    copyFailed: 'Görüntü kopyalanamadı. Tekrar deneyin.',
    sendFailed: 'Görüntü gönderilemedi. Tekrar deneyin.',
    cancelFailed: 'Görüntü iptal edilemedi. Tekrar deneyin.',
  },
} satisfies CaptureMessages
