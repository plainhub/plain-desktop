
/*++

Copyright (c) Microsoft Corporation All Rights Reserved

Module Name:

    minitopo.h

Abstract:

    Declaration of topology miniport.

--*/

#ifndef _SYSVAD_MINTOPO_H_
#define _SYSVAD_MINTOPO_H_

#include "basetopo.h"

//=============================================================================
// Classes
//=============================================================================

///////////////////////////////////////////////////////////////////////////////
// CMiniportTopology
//

#pragma code_seg()
class CMiniportTopology :
    public CMiniportTopologySYSVAD,
    public IMiniportTopology,
    public CUnknown
{
  private:
    eDeviceType             m_DeviceType;

    typedef struct
    {
        AUDIOPOSTURE_ORIENTATION    Orientation;
    }SYSVAD_AUDIOPOSTURE;

    // Assuming that Each filter will have only one endpoint supporting posture
    SYSVAD_AUDIOPOSTURE m_PostureCache;

    AUDIORESOURCEMANAGEMENT_RESOURCEGROUP   m_ResourceGroup {0};

    union {
        PVOID               m_DeviceContext;
    };

public:
    DECLARE_STD_UNKNOWN();
    CMiniportTopology
    (
        _In_opt_    PUNKNOWN                UnknownOuter,
        _In_        PCFILTER_DESCRIPTOR    *FilterDesc,
        _In_        USHORT                  DeviceMaxChannels,
        _In_        eDeviceType             DeviceType,
        _In_opt_    PVOID                   DeviceContext
    )
    : CUnknown(UnknownOuter),
      CMiniportTopologySYSVAD(FilterDesc, DeviceMaxChannels),
      m_DeviceType(DeviceType),
      m_DeviceContext(DeviceContext)
    {
        m_PostureCache.Orientation = AUDIOPOSTURE_ORIENTATION_NOTROTATED;

    }

    ~CMiniportTopology();

    IMP_IMiniportTopology;

    NTSTATUS PropertyHandlerJackDescription
    (
        _In_        PPCPROPERTY_REQUEST                         PropertyRequest,
        _In_        ULONG                                       cJackDescriptions,
        _In_reads_(cJackDescriptions) PKSJACK_DESCRIPTION       *JackDescriptions
    );

    NTSTATUS PropertyHandlerJackDescription2
    (
        _In_        PPCPROPERTY_REQUEST                         PropertyRequest,
        _In_        ULONG                                       cJackDescriptions,
        _In_reads_(cJackDescriptions) PKSJACK_DESCRIPTION       *JackDescriptions,
        _In_        DWORD                                       JackCapabilities
    );

    NTSTATUS PropertyHandlerJackDescription3
    (
        _In_        PPCPROPERTY_REQUEST                         PropertyRequest,
        _In_        ULONG                                       cJackDescriptions,
        _In_reads_(cJackDescriptions) PKSJACK_DESCRIPTION       *JackDescriptions,
        _In_        ULONG                                       ConfigId
    );

    NTSTATUS PropertyHandlerAudioResourceGroup
    (
        _In_        PPCPROPERTY_REQUEST         PropertyRequest
    );

    NTSTATUS PropertyHandler_SetAudioResourceGroup
    (
        _In_        PPCPROPERTY_REQUEST         PropertyRequest
    );

    NTSTATUS PropertyHandlerAudioPostureOrientation
    (
        _In_        PPCPROPERTY_REQUEST                                         PropertyRequest,
        _In_        ULONG                                                       cAudioPostureInfos,
        _In_reads_(cAudioPostureInfos) PSYSVAD_AUDIOPOSTURE_INFO                *AudioPostureInfos
    );

    NTSTATUS PropertyHandler_AudioPostureOrientationBasicSupport
    (
        _In_ PPCPROPERTY_REQUEST    PropertyRequest
    );

    NTSTATUS PropertyHandler_SetAudioPostureOrientation
    (
        _In_ PPCPROPERTY_REQUEST                    PropertyRequest
    );


    PVOID GetDeviceContext() { return m_DeviceContext;  }

    friend NTSTATUS PropertyHandler_BthHfpVolumeLevel_BasicSupport(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest);
    friend NTSTATUS PropertyHandler_BthHfpJackContainerId(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest,
        _In_ ULONG                    cJackDescriptions,
        _In_reads_(cJackDescriptions) PKSJACK_DESCRIPTION * JackDescriptions);
    friend NTSTATUS PropertyHandler_BthHfpMicVolumeLevel(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest);
    friend NTSTATUS PropertyHandler_BthHfpSpeakerVolumeLevel(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest);
    friend NTSTATUS PropertyHandler_UsbHsJackContainerId(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest,
        _In_ ULONG                    cJackDescriptions,
        _In_reads_(cJackDescriptions) PKSJACK_DESCRIPTION * JackDescriptions);
    friend NTSTATUS PropertyHandler_UsbHsVolumeLevel_BasicSupport(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest);
    friend NTSTATUS PropertyHandler_UsbHsMicVolumeLevel(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest);
    friend NTSTATUS PropertyHandler_UsbHsMute_BasicSupport(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest);
    friend NTSTATUS PropertyHandler_UsbHsMicMute(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest);
    friend NTSTATUS PropertyHandler_A2dpHpJackContainerId(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest,
        _In_ ULONG                    cJackDescriptions,
        _In_reads_(cJackDescriptions) PKSJACK_DESCRIPTION * JackDescriptions);
    friend NTSTATUS PropertyHandler_A2dpHpVolumeLevel_BasicSupport(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest);
    friend NTSTATUS PropertyHandler_A2dpHpMute_BasicSupport(
        _In_ PPCPROPERTY_REQUEST      PropertyRequest);
};

typedef CMiniportTopology *PCMiniportTopology;

NTSTATUS CMiniportTopology_EventHandler_JackState
(
    _In_  PPCEVENT_REQUEST EventRequest
);

#endif // _SYSVAD_MINTOPO_H_
