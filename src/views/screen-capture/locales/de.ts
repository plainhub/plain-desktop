import type { CaptureMessages } from '../capture-localization'

export default {
  a11y: {
    toolbar: 'Werkzeuge für Bildschirmaufnahmen',
    annotationTools: 'Anmerkungswerkzeuge',
    history: 'Verlauf',
    colors: 'Farben',
    strokeWidth: 'Strichstärke',
    actions: 'Aufnahmeaktionen',
    capturedScreen: 'Aufgenommener Bildschirm',
    annotations: 'Anmerkungen zur Bildschirmaufnahme',
    resizeSelection: 'Auswahlgröße ändern {handle}',
    annotationText: 'Anmerkungstext',
    color: 'Farbe {color}',
    strokeWidthOption: 'Strichstärke {width}',
  },
  instruction: { title: 'Bildschirmaufnahme', select: 'Bereich ziehen oder Fenster anklicken' },
  tools: { select: 'Auswählen / Verschieben', rectangle: 'Rechteck', ellipse: 'Ellipse', arrow: 'Pfeil', pen: 'Stift', text: 'Text', mosaic: 'Mosaik' },
  actions: { undo: 'Rückgängig', redo: 'Wiederholen', save: 'Speichern', cancel: 'Abbrechen', confirm: 'Bestätigen' },
  status: { saving: 'Aufnahme wird gespeichert…', copying: 'Aufnahme wird kopiert…', sending: 'Aufnahme wird gesendet…', canceling: 'Aufnahme wird abgebrochen…' },
  errors: {
    saveFailed: 'Die Aufnahme konnte nicht gespeichert werden. Bitte erneut versuchen.',
    copyFailed: 'Die Aufnahme konnte nicht kopiert werden. Bitte erneut versuchen.',
    sendFailed: 'Die Aufnahme konnte nicht gesendet werden. Bitte erneut versuchen.',
    cancelFailed: 'Die Aufnahme konnte nicht abgebrochen werden. Bitte erneut versuchen.',
  },
} satisfies CaptureMessages
