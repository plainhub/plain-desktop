use super::server::Characteristic;
use super::{advertised, advertising_available, radio, scan_active, scan_status};
use plain_rs::infrastructure::protocols::ble;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::{mpsc, oneshot};
use windows::{
    Devices::{
        Bluetooth::{
            Advertisement::{
                BluetoothLEAdvertisementReceivedEventArgs, BluetoothLEAdvertisementWatcher,
                BluetoothLEAdvertisementWatcherStatus,
                BluetoothLEAdvertisementWatcherStoppedEventArgs, BluetoothLEScanningMode,
            },
            BluetoothAdapter, BluetoothCacheMode, BluetoothConnectionStatus, BluetoothError,
            BluetoothLEDevice,
            GenericAttributeProfile::*,
        },
        Radios::{Radio as WinRadio, RadioState},
    },
    Foundation::TypedEventHandler,
    Storage::Streams::{DataReader, DataWriter, IBuffer},
    Win32::System::Com::{CO_MTA_USAGE_COOKIE, CoDecrementMTAUsage, CoIncrementMTAUsage},
    core::{GUID, IInspectable},
};

#[derive(Default)]
pub(super) struct Radio {
    native: tokio::sync::Mutex<Option<NativeRadio>>,
    advertising: tokio::sync::Mutex<Option<Advertisement>>,
}

impl Radio {
    pub(super) fn start_scan(&self) -> Result<(), String> {
        tauri::async_runtime::spawn(async {
            let mut native = radio().platform.native.lock().await;
            if !scan_active() {
                return;
            }
            if native.is_none() {
                match NativeRadio::open().await {
                    Ok(opened) => *native = Some(opened),
                    Err(error) => {
                        scan_status(status(error.code()));
                        log::debug!("Opening Windows Bluetooth failed: {error}");
                        return;
                    }
                }
            }
            native.as_ref().unwrap().refresh();
        });
        Ok(())
    }

    pub(super) fn stop_scan(&self) {
        tauri::async_runtime::spawn(async {
            let native = radio().platform.native.lock().await;
            if !scan_active() {
                if let Some(native) = native.as_ref() {
                    if let Err(error) = native.watcher.Stop() {
                        log::debug!("Closing Windows Bluetooth scan failed: {error}");
                    }
                }
            }
        });
    }

    pub(super) fn shutdown(&self) {
        tauri::async_runtime::spawn(async {
            let platform = &radio().platform;
            platform.advertising.lock().await.take();
            platform.native.lock().await.take();
        });
    }

    pub(super) async fn connect(
        &'static self,
        peer: String,
        service: String,
        channel: ble::Channel,
        frames: mpsc::Sender<Vec<u8>>,
    ) -> Result<Connection, String> {
        Connection::open(
            &peer,
            &service,
            Characteristic::from_channel(channel).uuid(),
            frames,
        )
        .await
        .map_err(|error| error.to_string())
    }

    pub(super) async fn advertise(&self, request: &super::Advertising) -> Result<(), String> {
        let mut advertising = self.advertising.lock().await;
        advertising.take();
        if let Some(service) = &request.service_uuid {
            *advertising = Some(Advertisement::open(service).await?);
        }
        Ok(())
    }
}

struct Mta(CO_MTA_USAGE_COOKIE);
// The process-wide MTA usage cookie can be released from any thread.
unsafe impl Send for Mta {}

impl Drop for Mta {
    fn drop(&mut self) {
        if let Err(error) = unsafe { CoDecrementMTAUsage(self.0) } {
            log::debug!("Closing Windows Bluetooth COM usage failed: {error}");
        }
    }
}

struct NativeRadio {
    radio: WinRadio,
    watcher: BluetoothLEAdvertisementWatcher,
    can_scan: bool,
    can_advertise: bool,
    received: i64,
    stopped: i64,
    changed: i64,
    _mta: Mta,
}

impl NativeRadio {
    async fn open() -> windows::core::Result<Self> {
        let mta = Mta(unsafe { CoIncrementMTAUsage()? });
        let adapter = BluetoothAdapter::GetDefaultAsync()?.await?;
        let can_scan = adapter.IsLowEnergySupported()? && adapter.IsCentralRoleSupported()?;
        let can_advertise = adapter.IsPeripheralRoleSupported()?;
        let bt_radio = adapter.GetRadioAsync()?.await?;
        let watcher = BluetoothLEAdvertisementWatcher::new()?;
        watcher.SetScanningMode(BluetoothLEScanningMode::Active)?;
        let received = watcher.Received(&TypedEventHandler::<
            _,
            BluetoothLEAdvertisementReceivedEventArgs,
        >::new(|_, args| {
            if let Some(args) = args.as_ref() {
                let peer = args.BluetoothAddress()?.to_string();
                for id in args.Advertisement()?.ServiceUuids()? {
                    advertised(peer.clone(), &format!("{id:?}"));
                }
            }
            Ok(())
        }))?;
        let stopped = watcher.Stopped(&TypedEventHandler::<
            _,
            BluetoothLEAdvertisementWatcherStoppedEventArgs,
        >::new(|_, args| {
            if scan_active() {
                if let Some(args) = args.as_ref() {
                    let status = match args.Error()? {
                        BluetoothError::Success => return Ok(()),
                        BluetoothError::DisabledByPolicy | BluetoothError::ConsentRequired => {
                            "denied"
                        }
                        BluetoothError::RadioNotAvailable | BluetoothError::DisabledByUser => "off",
                        _ => "unsupported",
                    };
                    scan_status(status);
                }
            }
            Ok(())
        }))?;
        let changed = bt_radio.StateChanged(&TypedEventHandler::new(|_, _| {
            tauri::async_runtime::spawn(async {
                if let Some(native) = radio().platform.native.lock().await.as_ref() {
                    native.refresh();
                }
            });
            Ok(())
        }))?;
        Ok(Self {
            radio: bt_radio,
            watcher,
            can_scan,
            can_advertise,
            received,
            stopped,
            changed,
            _mta: mta,
        })
    }

    fn refresh(&self) {
        match self.radio.State() {
            Ok(RadioState::On) => {
                if scan_active() {
                    let state = if self.can_scan {
                        match self.watcher.Status().and_then(|status| {
                            if status == BluetoothLEAdvertisementWatcherStatus::Started {
                                Ok(())
                            } else {
                                self.watcher.Start()
                            }
                        }) {
                            Ok(()) => "scanning",
                            Err(error) => status(error.code()),
                        }
                    } else {
                        "unsupported"
                    };
                    scan_status(state);
                } else if self.can_scan {
                    scan_status("scanning");
                }
                advertising_available(self.can_advertise);
            }
            Ok(state) => {
                scan_status(if state == RadioState::Disabled {
                    "denied"
                } else {
                    "off"
                });
                advertising_available(false);
            }
            Err(error) => {
                scan_status(status(error.code()));
                advertising_available(false);
            }
        }
    }
}

impl Drop for NativeRadio {
    fn drop(&mut self) {
        let _ = self.radio.RemoveStateChanged(self.changed);
        let _ = self.watcher.RemoveReceived(self.received);
        let _ = self.watcher.RemoveStopped(self.stopped);
        let _ = self.watcher.Stop();
    }
}

fn status(error: windows::core::HRESULT) -> &'static str {
    if error == windows::Win32::Foundation::E_ACCESSDENIED {
        "denied"
    } else {
        "unsupported"
    }
}

pub(super) struct Connection {
    device: BluetoothLEDevice,
    service: GattDeviceService,
    characteristic: GattCharacteristic,
    value_changed: Option<i64>,
    closed: Option<i64>,
    limit: usize,
}

impl Connection {
    async fn open(
        peer: &str,
        service: &str,
        characteristic: &str,
        frames: mpsc::Sender<Vec<u8>>,
    ) -> windows::core::Result<Self> {
        let address = peer.parse().map_err(|_| invalid())?;
        let device = BluetoothLEDevice::FromBluetoothAddressAsync(address)?.await?;
        let services = device
            .GetGattServicesForUuidWithCacheModeAsync(
                GUID::try_from(service)?,
                BluetoothCacheMode::Uncached,
            )?
            .await?;
        gatt_success(services.Status()?)?;
        let service = services.Services()?.GetAt(0)?;
        let characteristics = service
            .GetCharacteristicsForUuidAsync(GUID::try_from(characteristic)?)?
            .await?;
        gatt_success(characteristics.Status()?)?;
        let characteristic = characteristics.Characteristics()?.GetAt(0)?;
        let limit = usize::from(service.Session()?.MaxPduSize()?)
            .saturating_sub(3)
            .min(512);
        let mut connection = Self {
            device,
            service,
            characteristic,
            value_changed: None,
            closed: None,
            limit,
        };
        let sender = Arc::new(Mutex::new(Some(frames)));
        let output = sender.clone();
        connection.value_changed = Some(connection.characteristic.ValueChanged(
            &TypedEventHandler::<_, GattValueChangedEventArgs>::new(move |_, args| {
                if let Some(args) = args.as_ref() {
                    let frame = read_buffer(&args.CharacteristicValue()?)?;
                    let mut output = output.lock().unwrap();
                    if output
                        .as_ref()
                        .is_some_and(|output| output.try_send(frame).is_err())
                    {
                        output.take();
                    }
                }
                Ok(())
            }),
        )?);
        connection.closed = Some(connection.device.ConnectionStatusChanged(
            &TypedEventHandler::<BluetoothLEDevice, _>::new(move |device, _| {
                if let Some(device) = device.as_ref() {
                    if device.ConnectionStatus()? == BluetoothConnectionStatus::Disconnected {
                        sender.lock().unwrap().take();
                    }
                }
                Ok(())
            }),
        )?);
        let status = connection
            .characteristic
            .WriteClientCharacteristicConfigurationDescriptorAsync(
                GattClientCharacteristicConfigurationDescriptorValue::Notify,
            )?
            .await?;
        gatt_success(status)?;
        Ok(connection)
    }

    pub(super) fn fragmented(&self) -> bool {
        true
    }

    pub(super) fn write_limit(&self) -> usize {
        self.limit
    }

    pub(super) async fn write(&self, frame: Vec<u8>) -> Result<(), String> {
        let send = async {
            let operation = self
                .characteristic
                .WriteValueWithResultAsync(&buffer(&frame)?)?;
            let result = operation.await?;
            gatt_success(result.Status()?)
        };
        send.await.map_err(|error| error.to_string())
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        if let Some(token) = self.closed.take() {
            let _ = self.device.RemoveConnectionStatusChanged(token);
        }
        if let Some(token) = self.value_changed.take() {
            let _ = self.characteristic.RemoveValueChanged(token);
        }
        let _ = self.service.Close();
        let _ = self.device.Close();
    }
}

struct Advertisement {
    service: GattServiceProvider,
    characteristics: Vec<LocalCharacteristic>,
    state: Option<i64>,
}

impl Advertisement {
    async fn open(uuid: &str) -> Result<Self, String> {
        async fn start(uuid: &str) -> windows::core::Result<Advertisement> {
            let result = GattServiceProvider::CreateAsync(GUID::try_from(uuid)?)?.await?;
            if result.Error()? != BluetoothError::Success {
                return Err(failure("Windows rejected the Bluetooth GATT service"));
            }
            let mut advertisement = Advertisement {
                service: result.ServiceProvider()?,
                characteristics: Vec::new(),
                state: None,
            };
            for characteristic in [Characteristic::Nearby, Characteristic::Http] {
                advertisement.characteristics.push(
                    LocalCharacteristic::create(&advertisement.service.Service()?, characteristic)
                        .await?,
                );
            }
            let (reply, result) = oneshot::channel();
            let reply = Mutex::new(Some(reply));
            advertisement.state = Some(
                advertisement
                    .service
                    .AdvertisementStatusChanged(&TypedEventHandler::<
                        _,
                        GattServiceProviderAdvertisementStatusChangedEventArgs,
                    >::new(move |_, args| {
                        if let Some(args) = args.as_ref() {
                            let state = args.Status()?;
                            if state != GattServiceProviderAdvertisementStatus::Created {
                                if let Some(reply) = reply.lock().unwrap().take() {
                                    let _ = reply.send(state);
                                }
                            }
                        }
                        Ok(())
                    }))?,
            );
            let parameters = GattServiceProviderAdvertisingParameters::new()?;
            parameters.SetIsDiscoverable(true)?;
            parameters.SetIsConnectable(true)?;
            advertisement
                .service
                .StartAdvertisingWithParameters(&parameters)?;
            match tokio::time::timeout(Duration::from_secs(6), result).await {
                Ok(Ok(GattServiceProviderAdvertisementStatus::Started)) => Ok(advertisement),
                _ => Err(failure(
                    "Windows did not start the Bluetooth service advertisement",
                )),
            }
        }
        start(uuid).await.map_err(|error| error.to_string())
    }
}

impl Drop for Advertisement {
    fn drop(&mut self) {
        if let Some(token) = self.state.take() {
            let _ = self.service.RemoveAdvertisementStatusChanged(token);
        }
        if let Err(error) = self.service.StopAdvertising() {
            log::debug!("Closing Windows Bluetooth advertising failed: {error}");
        }
    }
}

type Clients = Arc<Mutex<Option<HashMap<String, GattSubscribedClient>>>>;

struct LocalCharacteristic {
    native: GattLocalCharacteristic,
    characteristic: Characteristic,
    clients: Clients,
    writes: Option<i64>,
    reads: Option<i64>,
    subscribed: Option<i64>,
}

impl LocalCharacteristic {
    async fn create(
        service: &GattLocalService,
        characteristic: Characteristic,
    ) -> windows::core::Result<Self> {
        let params = GattLocalCharacteristicParameters::new()?;
        params.SetCharacteristicProperties(
            GattCharacteristicProperties::Notify
                | GattCharacteristicProperties::Write
                | GattCharacteristicProperties::Read,
        )?;
        params.SetReadProtectionLevel(GattProtectionLevel::Plain)?;
        params.SetWriteProtectionLevel(GattProtectionLevel::Plain)?;
        let result = service
            .CreateCharacteristicAsync(GUID::try_from(characteristic.uuid())?, &params)?
            .await?;
        if result.Error()? != BluetoothError::Success {
            return Err(failure(
                "Windows rejected the Bluetooth GATT characteristic",
            ));
        }
        let mut local = Self {
            native: result.Characteristic()?,
            characteristic,
            clients: Arc::new(Mutex::new(Some(HashMap::new()))),
            writes: None,
            reads: None,
            subscribed: None,
        };
        let clients = local.clients.clone();
        local.subscribed = Some(local.native.SubscribedClientsChanged(&TypedEventHandler::<
            GattLocalCharacteristic,
            IInspectable,
        >::new(
            move |sender, _| {
                if let Some(sender) = sender.as_ref() {
                    sync_clients(sender, characteristic, &clients)?;
                }
                Ok(())
            },
        ))?);
        let clients = local.clients.clone();
        local.writes =
            Some(local.native.WriteRequested(&TypedEventHandler::<
                GattLocalCharacteristic,
                GattWriteRequestedEventArgs,
            >::new(move |sender, args| {
                if let (Some(sender), Some(args)) =
                    (sender.as_ref().cloned(), args.as_ref().cloned())
                {
                    let deferral = args.GetDeferral()?;
                    let clients = clients.clone();
                    tauri::async_runtime::spawn(async move {
                        let result = handle_write(sender, args, characteristic, clients).await;
                        if let Err(error) = result.and(deferral.Complete()) {
                            log::debug!("Windows incoming Bluetooth write failed: {error}");
                        }
                    });
                }
                Ok(())
            }))?);
        local.reads = Some(local.native.ReadRequested(&TypedEventHandler::<
            _,
            GattReadRequestedEventArgs,
        >::new(|_, args| {
            if let Some(args) = args.as_ref().cloned() {
                let deferral = args.GetDeferral()?;
                tauri::async_runtime::spawn(async move {
                    let result = async {
                        let request = args.GetRequestAsync()?.await?;
                        if request.Offset()? == 0 {
                            request.RespondWithValue(&buffer(&[])?)
                        } else {
                            request.RespondWithProtocolError(0x07)
                        }
                    }
                    .await;
                    if let Err(error) = result.and(deferral.Complete()) {
                        log::debug!("Windows incoming Bluetooth read failed: {error}");
                    }
                });
            }
            Ok(())
        }))?);
        Ok(local)
    }
}

impl Drop for LocalCharacteristic {
    fn drop(&mut self) {
        if let Some(clients) = self.clients.lock().unwrap().take() {
            for address in clients.keys() {
                radio().server.unsubscribe(address, self.characteristic);
            }
        }
        if let Some(token) = self.writes.take() {
            let _ = self.native.RemoveWriteRequested(token);
        }
        if let Some(token) = self.reads.take() {
            let _ = self.native.RemoveReadRequested(token);
        }
        if let Some(token) = self.subscribed.take() {
            let _ = self.native.RemoveSubscribedClientsChanged(token);
        }
    }
}

fn sync_clients(
    native: &GattLocalCharacteristic,
    characteristic: Characteristic,
    clients: &Clients,
) -> windows::core::Result<()> {
    let mut clients = clients.lock().unwrap();
    let Some(clients) = clients.as_mut() else {
        return Ok(());
    };
    let mut active = HashMap::new();
    for client in native.SubscribedClients()? {
        let address = client.Session()?.DeviceId()?.Id()?.to_string();
        if clients.get(&address) == Some(&client) {
            active.insert(address, client);
            continue;
        }
        let limit = usize::from(client.MaxNotificationSize()?);
        let notify_client = client.clone();
        let notify_characteristic = native.clone();
        let subscribed =
            radio()
                .server
                .subscribe(address.clone(), characteristic, limit, move |frame| {
                    let target = notify_client.clone();
                    let characteristic = notify_characteristic.clone();
                    async move {
                        let result = async {
                            let operation = characteristic
                                .NotifyValueForSubscribedClientAsync(&buffer(&frame)?, &target)?;
                            let outcome = operation.await?;
                            gatt_success(outcome.Status()?)
                        }
                        .await;
                        result.map_err(|error| error.to_string())
                    }
                });
        if subscribed {
            active.insert(address, client);
        }
    }
    for address in clients
        .keys()
        .filter(|address| !active.contains_key(*address))
    {
        radio().server.unsubscribe(address, characteristic);
    }
    *clients = active;
    Ok(())
}

async fn handle_write(
    native: GattLocalCharacteristic,
    args: GattWriteRequestedEventArgs,
    characteristic: Characteristic,
    clients: Clients,
) -> windows::core::Result<()> {
    let request = args.GetRequestAsync()?.await?;
    if request.Offset()? != 0 {
        return request.RespondWithProtocolError(0x07);
    }
    sync_clients(&native, characteristic, &clients)?;
    let address = args.Session()?.DeviceId()?.Id()?.to_string();
    let frame = read_buffer(&request.Value()?)?;
    if radio().server.write(&address, characteristic, &frame) {
        request.Respond()
    } else {
        request.RespondWithProtocolError(0x0d)
    }
}

fn buffer(bytes: &[u8]) -> windows::core::Result<IBuffer> {
    let writer = DataWriter::new()?;
    writer.WriteBytes(bytes)?;
    writer.DetachBuffer()
}

fn read_buffer(buffer: &IBuffer) -> windows::core::Result<Vec<u8>> {
    let length = buffer.Length()? as usize;
    if length == 0 || length > 512 {
        return Err(invalid());
    }
    let mut frame = vec![0; length];
    DataReader::FromBuffer(buffer)?.ReadBytes(&mut frame)?;
    Ok(frame)
}

fn failure(message: &str) -> windows::core::Error {
    windows::core::Error::new(windows::Win32::Foundation::E_FAIL, message)
}

fn invalid() -> windows::core::Error {
    windows::core::Error::from_hresult(windows::Win32::Foundation::E_INVALIDARG)
}

fn gatt_success(status: GattCommunicationStatus) -> windows::core::Result<()> {
    if status == GattCommunicationStatus::Success {
        Ok(())
    } else {
        Err(failure(&format!(
            "Windows Bluetooth GATT status {}",
            status.0
        )))
    }
}

pub(super) fn open_settings(window: &tauri::WebviewWindow) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    window
        .opener()
        .open_url("ms-settings:bluetooth", None::<&str>)
        .map_err(|error| error.to_string())
}
