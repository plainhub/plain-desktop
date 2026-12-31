import type { CaptureMessages } from '../capture-localization'

export default {
  a11y: {
    toolbar: 'Strumenti di cattura schermo',
    annotationTools: 'Strumenti di annotazione',
    history: 'Cronologia',
    colors: 'Colori',
    strokeWidth: 'Spessore tratto',
    actions: 'Azioni di cattura',
    capturedScreen: 'Schermata acquisita',
    annotations: 'Annotazioni della cattura',
    resizeSelection: 'Ridimensiona selezione {handle}',
    annotationText: 'Testo annotazione',
    color: 'Colore {color}',
    strokeWidthOption: 'Spessore tratto {width}',
  },
  instruction: { title: 'Cattura schermo', select: 'Trascina un’area o fai clic su una finestra' },
  tools: { select: 'Seleziona / Sposta', rectangle: 'Rettangolo', ellipse: 'Ellisse', arrow: 'Freccia', pen: 'Penna', text: 'Testo', mosaic: 'Mosaico' },
  actions: { undo: 'Annulla', redo: 'Ripeti', save: 'Salva', cancel: 'Annulla', confirm: 'Conferma' },
  status: { saving: 'Salvataggio cattura…', copying: 'Copia cattura…', sending: 'Invio cattura…', canceling: 'Annullamento cattura…' },
  errors: {
    saveFailed: 'Impossibile salvare la cattura. Riprova.',
    copyFailed: 'Impossibile copiare la cattura. Riprova.',
    sendFailed: 'Impossibile inviare la cattura. Riprova.',
    cancelFailed: 'Impossibile annullare la cattura. Riprova.',
  },
} satisfies CaptureMessages
