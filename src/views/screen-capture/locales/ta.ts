import type { CaptureMessages } from '../capture-localization'

export default {
  a11y: {
    toolbar: 'திரைப்பிடிப்பு கருவிகள்',
    annotationTools: 'குறிப்புக் கருவிகள்',
    history: 'வரலாறு',
    colors: 'நிறங்கள்',
    strokeWidth: 'கோட்டு அகலம்',
    actions: 'பிடிப்பு செயல்கள்',
    capturedScreen: 'பிடிக்கப்பட்ட திரை',
    annotations: 'திரைப்பிடிப்பு குறிப்புகள்',
    resizeSelection: 'தேர்வின் அளவை மாற்று {handle}',
    annotationText: 'குறிப்பு உரை',
    color: 'நிறம் {color}',
    strokeWidthOption: 'கோட்டு அகலம் {width}',
  },
  instruction: { title: 'திரைப் பிடிப்பு', select: 'பகுதியை இழுக்கவும் அல்லது சாளரத்தைக் கிளிக் செய்யவும்' },
  tools: { select: 'தேர்ந்தெடு / நகர்த்து', rectangle: 'செவ்வகம்', ellipse: 'நீள்வட்டம்', arrow: 'அம்பு', pen: 'பேனா', text: 'உரை', mosaic: 'மொசைக்' },
  actions: { undo: 'செயல்தவிர்', redo: 'மீண்டும் செய்', save: 'சேமி', cancel: 'ரத்துசெய்', confirm: 'உறுதிசெய்' },
  status: { saving: 'பிடிப்பு சேமிக்கப்படுகிறது…', copying: 'பிடிப்பு நகலெடுக்கப்படுகிறது…', sending: 'பிடிப்பு அனுப்பப்படுகிறது…', canceling: 'பிடிப்பு ரத்துசெய்யப்படுகிறது…' },
  errors: {
    saveFailed: 'பிடிப்பைச் சேமிக்க முடியவில்லை. மீண்டும் முயலவும்.',
    copyFailed: 'பிடிப்பை நகலெடுக்க முடியவில்லை. மீண்டும் முயலவும்.',
    sendFailed: 'பிடிப்பை அனுப்ப முடியவில்லை. மீண்டும் முயலவும்.',
    cancelFailed: 'பிடிப்பை ரத்துசெய்ய முடியவில்லை. மீண்டும் முயலவும்.',
  },
} satisfies CaptureMessages
