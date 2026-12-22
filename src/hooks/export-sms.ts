import { getFileName } from '@/lib/file-path'
import { ref, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ISms } from '@/lib/interfaces'
import { popModal } from '@/components/modal'
import { getFileUrlByPath } from '@/lib/api/file'
import { formatDateTime } from '@/lib/format'
import { controlDownloads, startGeneratedDownload } from '@/lib/download-batch'
import { smsGQL } from '@/lib/api/query'
import { GqlError } from '@/lib/api/gql-error'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import { ZipWriter } from '@/lib/zip-writer'

export const formats = [
  { value: 'json', labelKey: 'export_format_json' },
  { value: 'text', labelKey: 'export_format_text' },
  { value: 'csv', labelKey: 'export_format_csv' },
] as const

function isSent(item: ISms): boolean {
  return item.type === 'SENT' || item.type === 'OUTBOX'
}

function escapeCSV(value: string): string {
  return `"${(value ?? '').replace(/"/g, '""')}"`
}

export function useExportSms(props: {
  query: string
  contactName: string
  urlTokenKey: Uint8Array | null
}) {
  const { t } = useI18n()

  const selectedFormat = ref('json')
  const exporting = ref(false)
  const progressText = ref('')
  let current: ReturnType<typeof startGeneratedDownload> | undefined

  onUnmounted(() => { if (current) void controlDownloads(current.batch, 'cancel') })

  function getDirection(item: ISms): string {
    return isSent(item) ? t('sent') : t('received')
  }

  function getSafeName(): string {
    return (
      (props.contactName || (props.query ? 'sms' : 'all_sms'))
        .replace(/[^\w\u4e00-\u9fa5\u3040-\u30ff]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '') || 'sms'
    )
  }

  async function loadMessages(execute: ReturnType<typeof bindGraphqlClient>, signal: AbortSignal) {
    progressText.value = t('export_loading_messages')
    const messages: ISms[] = []
    while (true) {
      signal.throwIfAborted()
      const result = await execute<{ sms: ISms[]; smsCount: number }>(smsGQL, { offset: messages.length, limit: 1000, query: props.query })
      if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
      const { sms, smsCount } = result.data
      messages.push(...sms)
      if (!sms.length || messages.length >= smsCount) return messages
    }
  }

  function buildMessageContent(zip: ZipWriter, sorted: ISms[], attachmentPaths: Map<ISms, string[]>, format: string) {
    if (format === 'json') {
      const data = sorted.map((msg) => ({
        id: msg.id, sentAt: msg.sentAt, address: msg.address, type: msg.type,
        direction: getDirection(msg), body: msg.body ?? '',
        serviceCenter: msg.serviceCenter ?? '', subscriptionId: msg.subscriptionId,
        isMms: msg.isMms ?? false,
        attachmentFiles: (msg.attachments ?? []).map((a, index) => ({
          name: a.name, contentType: a.contentType,
          localPath: attachmentPaths.get(msg)![index],
        })),
        tags: (msg.tags ?? []).map((tag) => tag.name),
      }))
      zip.addFile(['messages.json'], JSON.stringify(data, null, 2))
    } else if (format === 'text') {
      const lines: string[] = []
      for (const msg of sorted) {
        const dir = isSent(msg) ? '→' : '←'
        lines.push(`[${formatDateTime(msg.sentAt)}] ${dir} ${msg.address}`)
        if (msg.body) lines.push(msg.body)
        for (const path of attachmentPaths.get(msg) ?? []) {
          lines.push(`[attachment: ${path}]`)
        }
        lines.push('')
      }
      zip.addFile(['messages.txt'], lines.join('\n'))
    } else if (format === 'csv') {
      const header = [escapeCSV(t('date')), escapeCSV(t('direction')), escapeCSV(t('address')), escapeCSV(t('body')), escapeCSV(t('attachments'))].join(',')
      const rows = sorted.map((msg) => {
        const attNames = (msg.attachments ?? []).map((a) => a.name || a.contentType).join('; ')
        return [escapeCSV(formatDateTime(msg.sentAt)), escapeCSV(getDirection(msg)), escapeCSV(msg.address ?? ''), escapeCSV(msg.body ?? ''), escapeCSV(attNames)].join(',')
      })
      zip.addFile(['messages.csv'], '\uFEFF' + header + '\n' + rows.join('\n'))
    }
  }

  async function fetchAttachments(zip: ZipWriter, sorted: ISms[], signal: AbortSignal) {
    const pathsByMessage = new Map<ISms, string[]>()
    zip.addDirectory(['attachments'])
    const totalAtt = sorted.reduce((s, m) => s + (m.attachments?.length ?? 0), 0)
    let fetchedAtt = 0
    for (const msg of sorted) {
      if (!msg.attachments?.length) continue
      const folder = ['attachments', msg.id] as const
      zip.addDirectory(folder)
      const paths: string[] = []
      pathsByMessage.set(msg, paths)
      for (const att of msg.attachments) {
        signal.throwIfAborted()
        const url = getFileUrlByPath(props.urlTokenKey, att.path)
        const fileName = att.name || getFileName(att.path) || `file_${fetchedAtt}`
        progressText.value = `${t('export_fetching_attachments')} ${fetchedAtt + 1}/${totalAtt}: ${fileName}`
        let content: Blob | undefined
        if (url) {
          try {
            const resp = await fetch(url, { signal })
            if (resp.ok) content = await resp.blob()
          } catch (e) {
            if ((e as Error)?.name === 'AbortError') throw e
          }
        }
        paths.push(zip.addFile([...folder, fileName], content))
        fetchedAtt++
      }
    }
    return pathsByMessage
  }

  async function doExport() {
    if (exporting.value) return
    const format = selectedFormat.value
    const execute = bindGraphqlClient()
    exporting.value = true
    current = startGeneratedDownload(`${getSafeName()}_sms.zip`, async signal => {
      const sorted = await loadMessages(execute, signal)
      sorted.sort((a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime())
      signal.throwIfAborted()
      const zip = new ZipWriter()
      progressText.value = t('export_preparing_data')
      const attachmentPaths = await fetchAttachments(zip, sorted, signal)
      buildMessageContent(zip, sorted, attachmentPaths, format)
      progressText.value = t('export_generating_zip')
      return zip.generate(signal)
    })
    await current.finished
    const completed = current.batch.done || current.batch.failedItems.length
    current = undefined
    exporting.value = false
    progressText.value = ''
    if (completed) popModal()
  }

  return { selectedFormat, exporting, progressText, doExport }
}
