import type { CaptureMessages } from '../capture-localization'

export default {
  a11y: {
    toolbar: 'Hulpmiddelen voor schermopname',
    annotationTools: 'Annotatiehulpmiddelen',
    history: 'Geschiedenis',
    colors: 'Kleuren',
    strokeWidth: 'Lijndikte',
    actions: 'Opnameacties',
    capturedScreen: 'Vastgelegd scherm',
    annotations: 'Annotaties bij schermopname',
    resizeSelection: 'Selectieformaat wijzigen {handle}',
    annotationText: 'Annotatietekst',
    color: 'Kleur {color}',
    strokeWidthOption: 'Lijndikte {width}',
  },
  instruction: { title: 'Schermopname', select: 'Sleep een gebied of klik op een venster' },
  tools: { select: 'Selecteren / Verplaatsen', rectangle: 'Rechthoek', ellipse: 'Ellips', arrow: 'Pijl', pen: 'Pen', text: 'Tekst', mosaic: 'Mozaïek' },
  actions: { undo: 'Ongedaan maken', redo: 'Opnieuw', save: 'Opslaan', cancel: 'Annuleren', confirm: 'Bevestigen' },
  status: { saving: 'Opname opslaan…', copying: 'Opname kopiëren…', sending: 'Opname verzenden…', canceling: 'Opname annuleren…' },
  errors: {
    saveFailed: 'De opname kon niet worden opgeslagen. Probeer opnieuw.',
    copyFailed: 'De opname kon niet worden gekopieerd. Probeer opnieuw.',
    sendFailed: 'De opname kon niet worden verzonden. Probeer opnieuw.',
    cancelFailed: 'De opname kon niet worden geannuleerd. Probeer opnieuw.',
  },
} satisfies CaptureMessages
