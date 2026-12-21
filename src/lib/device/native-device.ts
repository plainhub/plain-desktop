import { GqlError } from '@/lib/api/gql-error'
import { nativeGqlFetch } from '@/lib/api/gql-client'
import type { IApp } from '@/lib/interfaces'

export type NativeDevice = Pick<IApp, 'deviceName' | 'deviceType'>

export async function readNativeDevice(): Promise<NativeDevice> {
  const result = await nativeGqlFetch<{ app: NativeDevice }>('query { app { deviceName deviceType } }')
  if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
  return result.data.app
}
