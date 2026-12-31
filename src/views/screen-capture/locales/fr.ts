import type { CaptureMessages } from '../capture-localization'

export default {
  a11y: {
    toolbar: 'Outils de capture d’écran',
    annotationTools: 'Outils d’annotation',
    history: 'Historique',
    colors: 'Couleurs',
    strokeWidth: 'Épaisseur du trait',
    actions: 'Actions de capture',
    capturedScreen: 'Écran capturé',
    annotations: 'Annotations de la capture d’écran',
    resizeSelection: 'Redimensionner la sélection {handle}',
    annotationText: 'Texte d’annotation',
    color: 'Couleur {color}',
    strokeWidthOption: 'Épaisseur du trait {width}',
  },
  instruction: { title: 'Capture d’écran', select: 'Tracez une zone ou cliquez sur une fenêtre' },
  tools: { select: 'Sélectionner / Déplacer', rectangle: 'Rectangle', ellipse: 'Ellipse', arrow: 'Flèche', pen: 'Stylo', text: 'Texte', mosaic: 'Mosaïque' },
  actions: { undo: 'Annuler', redo: 'Rétablir', save: 'Enregistrer', cancel: 'Annuler', confirm: 'Confirmer' },
  status: { saving: 'Enregistrement de la capture…', copying: 'Copie de la capture…', sending: 'Envoi de la capture…', canceling: 'Annulation de la capture…' },
  errors: {
    saveFailed: 'Impossible d’enregistrer la capture. Réessayez.',
    copyFailed: 'Impossible de copier la capture. Réessayez.',
    sendFailed: 'Impossible d’envoyer la capture. Réessayez.',
    cancelFailed: 'Impossible d’annuler la capture. Réessayez.',
  },
} satisfies CaptureMessages
