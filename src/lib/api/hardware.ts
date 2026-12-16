import { nativeGqlFetch, type bindGraphqlClient } from '@/lib/api/gql-client'
import { GqlError, type GraphqlFailure } from '@/lib/api/gql-error'
import { requestCameraKeyFrameGQL, setCameraTorchGQL, setCameraZoomGQL, setCameraFacingGQL, startHardwareSessionGQL, stopHardwareSessionGQL } from '@/lib/api/mutation'
import { cameraControlsGQL, hardwareSessionsGQL, hardwareTargetGQL } from '@/lib/api/query'
import type { GqlResultType } from '@/lib/api/graphql/operations'

export type HardwareSession = GqlResultType<'startHardwareSessionGQL'>['startHardwareSession']
export type CameraControls = GqlResultType<'cameraControlsGQL'>['cameraControls']
export type HardwareType = HardwareSession['type']
type Target = string | ReturnType<typeof bindGraphqlClient>

async function call<Name extends 'requestCameraKeyFrameGQL' | 'setCameraZoomGQL' | 'setCameraTorchGQL' | 'cameraControlsGQL' | 'hardwareSessionsGQL' | 'hardwareTargetGQL' | 'startHardwareSessionGQL' | 'stopHardwareSessionGQL' | 'setCameraFacingGQL'>(
  id: Target, document: string, variables?: Record<string, unknown>,
): Promise<GqlResultType<Name>> {
  const { data, errors } = typeof id === 'string'
    ? await nativeGqlFetch<GqlResultType<Name>>(document, variables, 5000, { kind: 'PEER', peerId: id })
    : await id<GqlResultType<Name>>(document, variables, 5000)
  if (errors?.length) throw GqlError.fromGraphql(errors[0] as GraphqlFailure)
  return data
}

export const readHardwareTarget = async (peerId: Target) =>
  (await call<'hardwareTargetGQL'>(peerId, hardwareTargetGQL)).app

export const readHardwareAccess = async (peerId: Target) => (await readHardwareTarget(peerId)).access

export const readHardwareSessions = async (peerId: Target) =>
  (await call<'hardwareSessionsGQL'>(peerId, hardwareSessionsGQL)).hardwareSessions

export const startHardware = async (peerId: Target, type: HardwareType) =>
  (await call<'startHardwareSessionGQL'>(peerId, startHardwareSessionGQL, { type })).startHardwareSession

export const readCameraControls = async (peerId: Target, id: string) =>
  (await call<'cameraControlsGQL'>(peerId, cameraControlsGQL, { id })).cameraControls

export const setCameraFacing = async (peerId: Target, id: string, facing: CameraControls['facing']) =>
  (await call<'setCameraFacingGQL'>(peerId, setCameraFacingGQL, { id, facing })).setCameraFacing

export const stopHardware = async (peerId: Target, id: string) =>
  (await call<'stopHardwareSessionGQL'>(peerId, stopHardwareSessionGQL, { id })).stopHardwareSession

export const setCameraZoom = async (target: Target, id: string, zoomPercent: number) =>
  (await call<'setCameraZoomGQL'>(target, setCameraZoomGQL, { id, zoomPercent })).setCameraZoom

export const setCameraTorch = async (target: Target, id: string, enabled: boolean) =>
  (await call<'setCameraTorchGQL'>(target, setCameraTorchGQL, { id, enabled })).setCameraTorch

export const requestCameraKeyFrame = async (target: Target, id: string) =>
  (await call<'requestCameraKeyFrameGQL'>(target, requestCameraKeyFrameGQL, { id })).requestCameraKeyFrame
