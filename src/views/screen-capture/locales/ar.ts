import type { CaptureMessages } from '../capture-localization'

export default {
  a11y: {
    toolbar: 'أدوات التقاط الشاشة',
    annotationTools: 'أدوات التعليق',
    history: 'السجل',
    colors: 'الألوان',
    strokeWidth: 'سُمك الخط',
    actions: 'إجراءات الالتقاط',
    capturedScreen: 'الشاشة الملتقطة',
    annotations: 'تعليقات لقطة الشاشة',
    resizeSelection: 'تغيير حجم التحديد {handle}',
    annotationText: 'نص التعليق',
    color: 'اللون {color}',
    strokeWidthOption: 'سُمك الخط {width}',
  },
  instruction: { title: 'التقاط الشاشة', select: 'اسحب لتحديد منطقة أو انقر على نافذة' },
  tools: { select: 'تحديد أو نقل', rectangle: 'مستطيل', ellipse: 'شكل بيضاوي', arrow: 'سهم', pen: 'قلم', text: 'نص', mosaic: 'فسيفساء' },
  actions: { undo: 'تراجع', redo: 'إعادة', save: 'حفظ', cancel: 'إلغاء', confirm: 'تأكيد' },
  status: { saving: 'جارٍ حفظ اللقطة…', copying: 'جارٍ نسخ اللقطة…', sending: 'جارٍ إرسال اللقطة…', canceling: 'جارٍ إلغاء الالتقاط…' },
  errors: {
    saveFailed: 'تعذّر حفظ اللقطة. حاول مرة أخرى.',
    copyFailed: 'تعذّر نسخ اللقطة. حاول مرة أخرى.',
    sendFailed: 'تعذّر إرسال اللقطة. حاول مرة أخرى.',
    cancelFailed: 'تعذّر إلغاء الالتقاط. حاول مرة أخرى.',
  },
} satisfies CaptureMessages
