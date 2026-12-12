import { expect, it } from 'vitest'
import { parseDocument, parseSchema } from '@/lib/api/graphql/parser'
import { generateOperationsSource } from '@/lib/api/graphql/codegen'

it('retains nullable and omitted rebuild scope in generated variable types', () => {
  const schema = parseSchema('type Mutation { rebuildFileIndex(volumeId: ID): Boolean! }')
  const ir = parseDocument('mutation($volumeId: ID) { rebuildFileIndex(volumeId: $volumeId) }')
  const source = generateOperationsSource([{ key: 'rebuildFileIndexGQL', ir }], schema)
  expect(source).toContain('volumeId?: string | null')
  expect(source).toContain('rebuildFileIndex: boolean')
})

it('keeps concrete chat content discriminants in union selections', () => {
  const schema = parseSchema(`
    input TextInput { text: String! retry: Int! = 0 }
    input FilesInput { ids: [ID!]! }
    input ChatContentInput @oneOf { text: TextInput files: FilesInput }
    type TextContent { text: String! }
    type FilesContent { count: Int! }
    union Content = TextContent | FilesContent
    type Mutation { send(content: ChatContentInput!): Content! }
  `)
  const ir = parseDocument('mutation($content:ChatContentInput!){send(content:$content){... on TextContent{__typename text} ... on FilesContent{__typename count}}}')
  const source = generateOperationsSource([{ key: 'send', ir }], schema)
  expect(source).toContain('__typename: "TextContent"')
  expect(source).toContain('__typename: "FilesContent"')
  expect(source).not.toContain('__typename?: unknown')
  expect(source).toContain('text: Input_TextInput')
  expect(source).toContain('files?: never')
  expect(source).toContain('text?: never')
  expect(source).toContain('retry?: number')
  expect(source).not.toContain('content: unknown')
})

it('merges shared discriminants and matching fragments into every concrete union member', () => {
  const schema = parseSchema(`
    type ActorData { clientId: String! }
    type FailureData { reason: String! }
    type EmptyData { id: ID! }
    union EventData = ActorData | FailureData | EmptyData
    type Query { event: EventData! }
  `)
  const ir = parseDocument(`query { event { __typename ... on ActorData { clientId } ...FailureFields } }
    fragment FailureFields on FailureData { reason }`)
  const source = generateOperationsSource([{ key: 'eventGQL', ir }], schema)
  expect(source).not.toContain('__typename: "EventData"')
  expect(source).toMatch(/__typename: "ActorData"\s+clientId: string/)
  expect(source).toMatch(/__typename: "FailureData"\s+reason: string/)
  expect(source).toContain('__typename: "EmptyData"')
})

it('makes a conditionally skipped non-null count optional in the result', () => {
  const schema = parseSchema('type Query { count: Int! }')
  const ir = parseDocument('query List($skipCount: Boolean! = false) { count @skip(if: $skipCount) }')
  const source = generateOperationsSource([{ key: 'listGQL', ir }], schema)
  expect(source).toContain('count?: number')
})
