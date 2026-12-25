import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { useSmsStore } from '@/stores/sms'
import { parseDocument } from '@/lib/api/graphql/parser'

const { gqlFetch, showActionError } = vi.hoisted(() => ({ gqlFetch: vi.fn(), showActionError: vi.fn() }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: {} }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ counter: {} }) }))
vi.mock('@/lib/api/cache', () => ({ deleteCachedByPrefix: vi.fn(), getCached: vi.fn(), setCached: vi.fn() }))

it.each([
  ['archiveConversations', 'archiveSmsConversation'],
  ['unarchiveConversations', 'unarchiveSmsConversation'],
] as const)('matches the Core ID argument when calling %s', async (action, field) => {
  gqlFetch.mockReset()
  showActionError.mockClear()
  const id = 'fixture-thread'
  gqlFetch.mockImplementation(async (document: string, variables: Record<string, string>) => {
    const [operation] = parseDocument(document).operations
    if (operation.type !== 'mutation') return { data: { smsConversations: [], smsConversationCount: 0 } }

    expect(operation.name).toBe(field)
    expect(operation.selections[0]).toMatchObject({ name: field, args: [{ name: 'id', value: { kind: 'variable', name: 'id' } }] })
    expect(variables).toEqual({ id })
    const definition = operation.variables.find(variable => variable.name === 'id')?.type
    if (definition?.ofType !== 'named' || definition.name !== 'ID' || !definition.nonNull) {
      return { errors: [{ message: 'The SMS archive resolver requires an ID! variable.' }] }
    }
    return { data: { [field]: true } }
  })
  const pinia = createPinia()
  const sms = useSmsStore(pinia)
  try {
    expect(await sms[action]([id])).toBe(true)
    expect(showActionError).not.toHaveBeenCalled()
  } finally { sms.$dispose() }
})

it('fetches the full trash count alongside box counts and refreshes down to zero', async () => {
  const sms = useSmsStore(createPinia())
  const smsBoxCounts = { total: 4, inbox: 3, sent: 1, drafts: 0 }
  gqlFetch.mockReset().mockResolvedValueOnce({ data: { smsBoxCounts, trash: 2 } })
    .mockResolvedValueOnce({ data: { smsBoxCounts, trash: 0 } })
  try {
    await sms.fetchCounts()
    expect(gqlFetch).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('trash: smsCount(query: "trash:true")'), {})
    expect(sms.trashCount).toBe(2)
    expect(sms.typesCount.get('INBOX')).toBe(3)
    await sms.fetchCounts(true)
    expect(sms.trashCount).toBe(0)
  } finally { sms.$dispose() }
})

it('holds old conversations until the latest filter completes and never publishes a late or failed filter as current', async () => {
  const sms = useSmsStore(createPinia())
  const pending: Array<(data: unknown) => void> = []
  gqlFetch.mockReset().mockImplementation(() => new Promise(resolve => pending.push(resolve)))
  const result = (id: string) => ({ data: { smsConversations: [{ id, address: 'synthetic', snippet: id, lastMessageAt: '', messageCount: 1, read: true }], smsConversationCount: 1 } })
  try {
    const all = sms.fetchConversations('', true, true)
    pending[0]!(result('all'))
    await all
    const inbox = sms.fetchConversations('type:INBOX', true, true)
    expect(sms.conversations.map(i => i.id)).toEqual(['all'])
    expect(sms.switching).toBe(true)
    const sent = sms.fetchConversations('type:SENT', true, true)
    pending[2]!(result('sent'))
    await sent
    pending[1]!(result('inbox'))
    await inbox
    expect(sms.conversations.map(i => i.id)).toEqual(['sent'])
    expect(sms.switching).toBe(false)
    const draft = sms.fetchConversations('type:DRAFT', true, true)
    pending[3]!({ errors: [{ message: 'NETWORK_ERROR' }] })
    await draft
    expect(sms.conversations).toEqual([])
    expect(sms.conversationCount).toBe(0)
    expect(sms.listError).toBe('NETWORK_ERROR')
    expect(sms.switching).toBe(false)
  } finally { sms.$dispose() }
})
