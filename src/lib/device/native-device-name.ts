import { GqlError } from '@/lib/api/gql-error'
import { nativeGqlFetch } from '@/lib/api/gql-client'

export async function readNativeDeviceName(): Promise<string> {
  const result = await nativeGqlFetch<{ app: { deviceName: string } }>('query { app { deviceName } }')
  if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
  return result.data.app.deviceName
}
