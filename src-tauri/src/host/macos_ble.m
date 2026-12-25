#import <CoreBluetooth/CoreBluetooth.h>

typedef void (*PlainBleState)(NSInteger);
typedef bool (*PlainBleAdvertisement)(const char *, const char *);
typedef void (*PlainBleBytes)(uint64_t, const void *, size_t);
typedef void (*PlainBleCompletion)(uint64_t, size_t);
typedef void (*PlainBleAvailability)(bool);
typedef void (*PlainBlePeripheralBytes)(uint64_t, const void *, size_t);
typedef uint64_t (*PlainBleOpened)(const char *);
typedef bool (*PlainBleSubscribe)(const char *, const char *, size_t);
typedef void (*PlainBleUnsubscribe)(const char *, const char *);
typedef void (*PlainBleNotifyReady)(void);
typedef bool (*PlainBleGattWrite)(const char *, const char *, const void *, size_t);

@interface PlainLink : NSObject <NSStreamDelegate>
@property(nonatomic, strong) CBL2CAPChannel *channel;
@property(nonatomic, strong) NSInputStream *input;
@property(nonatomic, strong) NSOutputStream *output;
@property(nonatomic, strong) NSData *pending;
@property(nonatomic) NSUInteger written;
@property(nonatomic) uint64_t operation;
@property(nonatomic, copy) NSString *address;
@property(nonatomic) uint64_t connection;
@property(nonatomic) PlainBleBytes centralBytes;
@property(nonatomic) PlainBlePeripheralBytes peripheralBytes;
@property(nonatomic) PlainBleCompletion completion;
@property(nonatomic, copy) void (^onEnd)(PlainLink *);
- (void)openChannel:(CBL2CAPChannel *)channel;
- (BOOL)enqueue:(NSData *)data operation:(uint64_t)operation;
- (void)close;
@end

@implementation PlainLink
- (void)openChannel:(CBL2CAPChannel *)channel {
    self.channel = channel;
    self.input = channel.inputStream;
    self.output = channel.outputStream;
    self.input.delegate = self;
    self.output.delegate = self;
    [self.input scheduleInRunLoop:NSRunLoop.mainRunLoop forMode:NSDefaultRunLoopMode];
    [self.output scheduleInRunLoop:NSRunLoop.mainRunLoop forMode:NSDefaultRunLoopMode];
    [self.input open];
    [self.output open];
}
- (void)close {
    [self.input close];
    [self.output close];
    self.input.delegate = nil;
    self.output.delegate = nil;
    [self.input removeFromRunLoop:NSRunLoop.mainRunLoop forMode:NSDefaultRunLoopMode];
    [self.output removeFromRunLoop:NSRunLoop.mainRunLoop forMode:NSDefaultRunLoopMode];
    self.input = nil;
    self.output = nil;
    self.channel = nil;
    self.pending = nil;
    if (self.operation) self.completion(self.operation, 0);
    self.operation = 0;
}
- (BOOL)enqueue:(NSData *)data operation:(uint64_t)operation {
    if (self.operation || !self.output || !data.length) return NO;
    self.operation = operation;
    self.pending = data;
    self.written = 0;
    [self flush];
    return YES;
}
- (void)flush {
    while (self.written < self.pending.length && self.output.hasSpaceAvailable) {
        const uint8_t *bytes = self.pending.bytes;
        NSInteger wrote = [self.output write:bytes + self.written maxLength:self.pending.length - self.written];
        if (wrote <= 0) break;
        self.written += (NSUInteger)wrote;
    }
    if (self.operation && self.written == self.pending.length) {
        uint64_t operation = self.operation;
        self.operation = 0;
        self.pending = nil;
        self.written = 0;
        self.completion(operation, 1);
    }
}
- (void)stream:(NSStream *)stream handleEvent:(NSStreamEvent)event {
    if (stream != self.input && stream != self.output) return;
    if (stream == self.input && event == NSStreamEventHasBytesAvailable) {
        uint8_t buffer[4096];
        NSInteger size = [self.input read:buffer maxLength:sizeof buffer];
        if (size > 0) {
            if (self.address) self.peripheralBytes(self.connection, buffer, (size_t)size);
            else self.centralBytes(self.connection, buffer, (size_t)size);
        }
    } else if (stream == self.output && event == NSStreamEventHasSpaceAvailable) {
        [self flush];
    } else if (event == NSStreamEventErrorOccurred || event == NSStreamEventEndEncountered) {
        if (self.address) self.peripheralBytes(self.connection, NULL, 0);
        else if (self.connection) self.centralBytes(self.connection, NULL, 0);
        [self close];
        if (self.onEnd) self.onEnd(self);
    }
}
@end

@interface PlainBleRadio : NSObject <CBCentralManagerDelegate, CBPeripheralDelegate, CBPeripheralManagerDelegate>
@property(nonatomic) CBCentralManager *manager;
@property(nonatomic) CBPeripheral *peer;
@property(nonatomic) CBUUID *service;
@property(nonatomic) CBUUID *psmCharacteristic;
@property(nonatomic) CBUUID *dataCharacteristic;
@property(nonatomic) CBCharacteristic *gattCharacteristic;
@property(nonatomic) NSUInteger writeLimit;
@property(nonatomic) PlainBleSubscribe gattSubscribe;
@property(nonatomic) PlainBleGattWrite gattWrite;
@property(nonatomic) PlainBleUnsubscribe gattUnsubscribe;
@property(nonatomic) PlainBleNotifyReady notifyReady;
@property(nonatomic) CBMutableCharacteristic *nearbyValue;
@property(nonatomic) CBMutableCharacteristic *httpValue;
@property(nonatomic) NSMutableDictionary<NSUUID *, CBPeripheral *> *discovered;
@property(nonatomic) BOOL scanning;
@property(nonatomic) uint64_t connecting;
@property(nonatomic) uint64_t writeOperation;
@property(nonatomic) uint64_t connection;
@property(nonatomic) PlainBleState stateCallback;
@property(nonatomic) PlainBleAdvertisement advertisementCallback;
@property(nonatomic) PlainBleBytes centralBytes;
@property(nonatomic) PlainBleCompletion completion;
@property(nonatomic) CBPeripheralManager *peripheralManager;
@property(nonatomic) CBMutableService *publishedService;
@property(nonatomic) CBUUID *advertisedService;
@property(nonatomic) CBUUID *publishedPsmUUID;
@property(nonatomic) CBMutableCharacteristic *psmValue;
@property(nonatomic) CBL2CAPPSM psm;
@property(nonatomic) uint64_t publishing;
@property(nonatomic) NSMutableDictionary<NSString *, PlainLink *> *links;
@property(nonatomic) PlainLink *centralLink;
@property(nonatomic) PlainBleAvailability availability;
@property(nonatomic) PlainBlePeripheralBytes peripheralBytes;
@property(nonatomic) PlainBleOpened opened;
- (void)unpublish;
- (void)closePeer;
- (void)openPeripheralChannel:(CBL2CAPChannel *)channel;
@end

static PlainBleRadio *radio;

@implementation PlainBleRadio
- (void)closePeer {
    [self.centralLink close];
    self.centralLink = nil;
    CBPeripheral *peer = self.peer;
    self.peer = nil;
    uint64_t connecting = self.connecting;
    uint64_t connection = self.connection;
    self.connecting = 0;
    self.connection = 0;
    self.gattCharacteristic = nil;
    uint64_t writing = self.writeOperation;
    self.writeOperation = 0;
    if (writing) self.completion(writing, 0);
    peer.delegate = nil;
    if (peer) [self.manager cancelPeripheralConnection:peer];
    if (connecting) self.completion(connecting, 0);
    if (connection) self.centralBytes(connection, NULL, 0);
}
- (void)centralManagerDidUpdateState:(CBCentralManager *)central {
    if (central.state == CBManagerStatePoweredOn) {
        if (self.scanning && !central.isScanning) {
            [central scanForPeripheralsWithServices:nil options:@{CBCentralManagerScanOptionAllowDuplicatesKey: @YES}];
        }
    } else {
        [self closePeer];
        [self.discovered removeAllObjects];
    }
    self.stateCallback(central.state);
}
- (void)centralManager:(CBCentralManager *)central didDiscoverPeripheral:(CBPeripheral *)peer
     advertisementData:(NSDictionary<NSString *, id> *)data RSSI:(NSNumber *)rssi {
    if (!self.scanning) return;
    NSString *identifier = peer.identifier.UUIDString;
    for (NSString *key in @[CBAdvertisementDataServiceUUIDsKey, CBAdvertisementDataOverflowServiceUUIDsKey]) {
        for (CBUUID *service in data[key]) {
            if (self.advertisementCallback(identifier.UTF8String, service.UUIDString.UTF8String)) {
                if (self.discovered.count >= 512 && !self.discovered[peer.identifier]) {
                    [self.discovered removeObjectForKey:self.discovered.allKeys.firstObject];
                }
                self.discovered[peer.identifier] = peer;
            }
        }
    }
}
- (void)centralManager:(CBCentralManager *)central didConnectPeripheral:(CBPeripheral *)peer {
    if (peer != self.peer) return;
    [peer discoverServices:@[self.service]];
}
- (void)centralManager:(CBCentralManager *)central didFailToConnectPeripheral:(CBPeripheral *)peer error:(NSError *)error {
    if (peer == self.peer) [self closePeer];
}
- (void)centralManager:(CBCentralManager *)central didDisconnectPeripheral:(CBPeripheral *)peer error:(NSError *)error {
    if (peer == self.peer) [self closePeer];
}
- (void)peripheral:(CBPeripheral *)peer didDiscoverServices:(NSError *)error {
    if (peer != self.peer) return;
    if (!error) for (CBService *service in peer.services) {
        if ([service.UUID isEqual:self.service]) {
            [peer discoverCharacteristics:@[self.psmCharacteristic, self.dataCharacteristic] forService:service];
            return;
        }
    }
    [self closePeer];
}
- (void)peripheral:(CBPeripheral *)peer didDiscoverCharacteristicsForService:(CBService *)service error:(NSError *)error {
    if (peer != self.peer) return;
    if (!error) for (CBCharacteristic *characteristic in service.characteristics) {
        if ([characteristic.UUID isEqual:self.psmCharacteristic]) {
            [peer readValueForCharacteristic:characteristic];
            uint64_t operation = self.connecting;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
                if (self.connecting == operation) [self startGatt:peer];
            });
            return;
        }
    }
    [self startGatt:peer];
}
- (void)startGatt:(CBPeripheral *)peer {
    if (peer != self.peer || !self.connecting || self.gattCharacteristic) return;
    for (CBService *service in peer.services) {
        if (![service.UUID isEqual:self.service]) continue;
        for (CBCharacteristic *candidate in service.characteristics) {
            if (![candidate.UUID isEqual:self.dataCharacteristic]) continue;
            self.gattCharacteristic = candidate;
            self.writeLimit = MIN(512, [peer maximumWriteValueLengthForType:CBCharacteristicWriteWithResponse]);
            [peer setNotifyValue:YES forCharacteristic:candidate];
            return;
        }
    }
    [self closePeer];
}
- (void)peripheral:(CBPeripheral *)peer didUpdateNotificationStateForCharacteristic:(CBCharacteristic *)characteristic error:(NSError *)error {
    if (peer != self.peer || characteristic != self.gattCharacteristic) return;
    if (error) {
        [self closePeer];
        return;
    }
    uint64_t operation = self.connecting;
    self.connecting = 0;
    if (operation) self.completion(operation, 2);
}
- (void)peripheral:(CBPeripheral *)peer didWriteValueForCharacteristic:(CBCharacteristic *)characteristic error:(NSError *)error {
    if (peer != self.peer || characteristic != self.gattCharacteristic) return;
    uint64_t operation = self.writeOperation;
    self.writeOperation = 0;
    if (operation) self.completion(operation, error ? 0 : 1);
}
- (void)peripheral:(CBPeripheral *)peer didUpdateValueForCharacteristic:(CBCharacteristic *)characteristic error:(NSError *)error {
    if (peer == self.peer && characteristic == self.gattCharacteristic && !error && characteristic.value.length) {
        self.centralBytes(self.connection, characteristic.value.bytes, characteristic.value.length);
        return;
    }
    if (peer != self.peer || !self.connecting || self.gattCharacteristic
        || ![characteristic.UUID isEqual:self.psmCharacteristic]) return;
    if (error || characteristic.value.length != 2) {
        [self startGatt:peer];
        return;
    }
    uint16_t psm = 0;
    [characteristic.value getBytes:&psm length:2];
    psm = CFSwapInt16LittleToHost(psm);
    if (!psm) {
        [self startGatt:peer];
        return;
    }
    if (@available(macOS 10.14, *)) [peer openL2CAPChannel:psm];
    else [self startGatt:peer];
}
- (void)peripheral:(CBPeripheral *)peer didOpenL2CAPChannel:(CBL2CAPChannel *)channel error:(NSError *)error {
    if (peer != self.peer || !self.connecting || self.gattCharacteristic) return;
    if (error || !channel || !channel.inputStream || !channel.outputStream) {
        [self startGatt:peer];
        return;
    }
    PlainLink *link = [PlainLink new];
    link.connection = self.connection;
    link.centralBytes = self.centralBytes;
    link.completion = self.completion;
    self.centralLink = link;
    [link openChannel:channel];
    uint64_t operation = self.connecting;
    self.connecting = 0;
    if (operation) self.completion(operation, 1);
}
- (void)unpublish {
    if (self.peripheralManager.state == CBManagerStatePoweredOn) {
        [self.peripheralManager stopAdvertising];
        if (@available(macOS 10.14, *)) {
            if (self.psm) [self.peripheralManager unpublishL2CAPChannel:self.psm];
        }
    }
    self.psm = 0;
    self.psmValue = nil;
    for (CBMutableCharacteristic *characteristic in @[self.nearbyValue ?: NSNull.null, self.httpValue ?: NSNull.null]) {
        if ((id)characteristic == NSNull.null) continue;
        for (CBCentral *central in characteristic.subscribedCentrals) {
            if (self.gattUnsubscribe) self.gattUnsubscribe(central.identifier.UUIDString.UTF8String, characteristic.UUID.UUIDString.UTF8String);
        }
    }
    if (self.peripheralManager.state == CBManagerStatePoweredOn) [self.peripheralManager removeAllServices];
    self.nearbyValue = nil;
    self.httpValue = nil;
    self.publishedService = nil;
    for (PlainLink *link in self.links.allValues) {
        if (link.address) self.peripheralBytes(link.connection, NULL, 0);
        [link close];
    }
    [self.links removeAllObjects];
    if (self.publishing) {
        self.completion(self.publishing, 0);
        self.publishing = 0;
    }
}
- (void)peripheralManagerDidUpdateState:(CBPeripheralManager *)manager {
    if (manager != self.peripheralManager) return;
    BOOL ready = manager.state == CBManagerStatePoweredOn;
    if (!ready) [self unpublish];
    self.availability(ready);
}
- (void)peripheralManager:(CBPeripheralManager *)manager didPublishL2CAPChannel:(CBL2CAPPSM)psm error:(NSError *)error {
    if (manager != self.peripheralManager || !self.publishing) return;
    if (!error && psm) {
        self.psm = psm;
        CBMutableCharacteristic *characteristic = [[CBMutableCharacteristic alloc]
            initWithType:self.publishedPsmUUID
            properties:CBCharacteristicPropertyRead
            value:nil
            permissions:CBAttributePermissionsReadable];
        self.psmValue = characteristic;
    }
    [self publishService:manager];
}
- (CBMutableCharacteristic *)dataCharacteristic:(CBUUID *)uuid {
    return [[CBMutableCharacteristic alloc]
        initWithType:uuid
        properties:CBCharacteristicPropertyWrite | CBCharacteristicPropertyNotify
        value:nil
        permissions:CBAttributePermissionsWriteable];
}
- (void)publishService:(CBPeripheralManager *)manager {
    self.nearbyValue = [self dataCharacteristic:[CBUUID UUIDWithString:@"d8d5c4a0-8f0a-4e7d-b9e1-706c70616911"]];
    self.httpValue = [self dataCharacteristic:[CBUUID UUIDWithString:@"d8d5c4a0-8f0a-4e7d-b9e1-706c70616913"]];
    NSMutableArray *characteristics = [NSMutableArray arrayWithObjects:self.nearbyValue, self.httpValue, nil];
    if (self.psmValue) [characteristics insertObject:self.psmValue atIndex:0];
    CBMutableService *service = [[CBMutableService alloc] initWithType:self.advertisedService primary:YES];
    service.characteristics = characteristics;
    self.publishedService = service;
    [manager addService:service];
}
- (void)peripheralManager:(CBPeripheralManager *)manager didAddService:(CBService *)service error:(NSError *)error {
    if (manager != self.peripheralManager || service != self.publishedService || !self.publishing) return;
    if (error) {
        [self unpublish];
        return;
    }
    [manager startAdvertising:@{CBAdvertisementDataServiceUUIDsKey: @[service.UUID]}];
}
- (void)peripheralManagerDidStartAdvertising:(CBPeripheralManager *)manager error:(NSError *)error {
    if (manager != self.peripheralManager || !self.publishing) return;
    if (error) {
        [self unpublish];
        return;
    }
    uint64_t operation = self.publishing;
    self.publishing = 0;
    self.completion(operation, 1);
}
- (void)peripheralManager:(CBPeripheralManager *)manager central:(CBCentral *)central didSubscribeToCharacteristic:(CBCharacteristic *)characteristic {
    if (manager != self.peripheralManager || !self.gattSubscribe) return;
    NSString *address = central.identifier.UUIDString;
    if (!address.length) return;
    NSUInteger limit = MIN(512, central.maximumUpdateValueLength);
    self.gattSubscribe(address.UTF8String, characteristic.UUID.UUIDString.UTF8String, limit);
}
- (void)peripheralManager:(CBPeripheralManager *)manager central:(CBCentral *)central didUnsubscribeFromCharacteristic:(CBCharacteristic *)characteristic {
    if (manager == self.peripheralManager && self.gattUnsubscribe
        && (characteristic == self.nearbyValue || characteristic == self.httpValue)) {
        self.gattUnsubscribe(central.identifier.UUIDString.UTF8String, characteristic.UUID.UUIDString.UTF8String);
    }
}
- (void)peripheralManagerIsReadyToUpdateSubscribers:(CBPeripheralManager *)manager {
    if (manager == self.peripheralManager && self.notifyReady) self.notifyReady();
}
- (void)peripheralManager:(CBPeripheralManager *)manager didReceiveWriteRequests:(NSArray<CBATTRequest *> *)requests {
    for (CBATTRequest *request in requests) {
        NSString *address = request.central.identifier.UUIDString;
        BOOL accepted = manager == self.peripheralManager && !request.offset && address.length && request.value.length
            && self.gattWrite
            && self.gattWrite(address.UTF8String, request.characteristic.UUID.UUIDString.UTF8String, request.value.bytes, request.value.length);
        [manager respondToRequest:request withResult:accepted ? CBATTErrorSuccess : CBATTErrorRequestNotSupported];
    }
}
- (void)peripheralManager:(CBPeripheralManager *)manager didReceiveReadRequest:(CBATTRequest *)request {
    if (manager != self.peripheralManager || request.characteristic != self.psmValue || request.offset || !self.psm) {
        [manager respondToRequest:request withResult:CBATTErrorInvalidOffset];
        return;
    }
    uint8_t bytes[2] = {(uint8_t)self.psm, (uint8_t)(self.psm >> 8)};
    request.value = [NSData dataWithBytes:bytes length:2];
    [manager respondToRequest:request withResult:CBATTErrorSuccess];
}
- (void)peripheralManager:(CBPeripheralManager *)manager didOpenL2CAPChannel:(CBL2CAPChannel *)channel error:(NSError *)error {
    if (manager != self.peripheralManager || error || !channel) return;
    [self openPeripheralChannel:channel];
}
- (void)openPeripheralChannel:(CBL2CAPChannel *)channel {
    NSString *address = channel.peer.identifier.UUIDString;
    uint64_t generation = address.length && channel.inputStream && channel.outputStream
        ? self.opened(address.UTF8String) : 0;
    if (!generation) {
        [channel.inputStream close];
        [channel.outputStream close];
        return;
    }
    PlainLink *previous = self.links[address];
    previous.address = nil;
    [previous close];
    PlainLink *link = [PlainLink new];
    link.address = address;
    link.connection = generation;
    link.peripheralBytes = self.peripheralBytes;
    link.completion = self.completion;
    __weak PlainBleRadio *owner = self;
    link.onEnd = ^(PlainLink *finished) {
        if (owner.links[address] == finished) [owner.links removeObjectForKey:address];
    };
    self.links[address] = link;
    [link openChannel:channel];
}
@end

void plain_macos_ble_start(bool scan, PlainBleState state, PlainBleAdvertisement advertisement, PlainBleBytes bytes,
        PlainBleCompletion completion, PlainBleAvailability availability, PlainBlePeripheralBytes peripheral,
        PlainBleOpened opened) {
    // Only an explicit scan may initiate Bluetooth permission requests.
    if (!scan) {
        if (@available(macOS 10.15, *)) {
            if (CBManager.authorization != CBManagerAuthorizationAllowedAlways) return;
        } else {
            return;
        }
    }
    if (!radio) {
        radio = [PlainBleRadio new];
        radio.discovered = [NSMutableDictionary dictionary];
        radio.links = [NSMutableDictionary dictionary];
    }
    radio.stateCallback = state;
    radio.advertisementCallback = advertisement;
    radio.centralBytes = bytes;
    radio.completion = completion;
    radio.availability = availability;
    radio.peripheralBytes = peripheral;
    radio.opened = opened;
    if (scan) radio.scanning = YES;
    if (!radio.manager) {
        radio.manager = [[CBCentralManager alloc] initWithDelegate:radio queue:nil
            options:@{CBCentralManagerOptionShowPowerAlertKey: @NO}];
    } else {
        [radio centralManagerDidUpdateState:radio.manager];
    }
    if (!radio.peripheralManager) {
        radio.peripheralManager = [[CBPeripheralManager alloc] initWithDelegate:radio queue:nil
            options:@{CBPeripheralManagerOptionShowPowerAlertKey: @NO}];
    } else {
        [radio peripheralManagerDidUpdateState:radio.peripheralManager];
    }
}

void plain_macos_ble_stop(void) {
    radio.scanning = NO;
    if (radio.manager.isScanning) [radio.manager stopScan];
}

void plain_macos_ble_connect(uint64_t operation, const char *identifier, const char *service, const char *psm, const char *data) {
    NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:@(identifier)];
    if (!uuid || radio.manager.state != CBManagerStatePoweredOn || radio.peer) {
        radio.completion(operation, 0);
        return;
    }
    CBPeripheral *peer = radio.discovered[uuid];
    if (!peer) {
        radio.completion(operation, 0);
        return;
    }
    radio.peer = peer;
    radio.connection = operation;
    radio.connecting = operation;
    radio.service = [CBUUID UUIDWithString:@(service)];
    radio.psmCharacteristic = [CBUUID UUIDWithString:@(psm)];
    radio.dataCharacteristic = [CBUUID UUIDWithString:@(data)];
    radio.gattCharacteristic = nil;
    peer.delegate = radio;
    [radio.manager connectPeripheral:peer options:nil];
}

void plain_macos_ble_write(uint64_t operation, const void *bytes, size_t size) {
    if (radio.gattCharacteristic) {
        if (radio.writeOperation) {
            radio.completion(operation, 0);
            return;
        }
        radio.writeOperation = operation;
        [radio.peer writeValue:[NSData dataWithBytes:bytes length:size]
            forCharacteristic:radio.gattCharacteristic
            type:CBCharacteristicWriteWithResponse];
        return;
    }
    NSData *data = [NSData dataWithBytes:bytes length:size];
    if (![radio.centralLink enqueue:data operation:operation]) radio.completion(operation, 0);
}

// -1: no such subscriber, 0: CoreBluetooth queue full, 1: frame queued.
int plain_macos_ble_notify(const char *address, const char *uuid, const void *bytes, size_t size) {
    __block int result = -1;
    void (^send)(void) = ^{
        CBUUID *target = [CBUUID UUIDWithString:@(uuid)];
        CBMutableCharacteristic *characteristic =
            [radio.nearbyValue.UUID isEqual:target] ? radio.nearbyValue :
            [radio.httpValue.UUID isEqual:target] ? radio.httpValue : nil;
        if (!characteristic || radio.peripheralManager.state != CBManagerStatePoweredOn) return;
        for (CBCentral *central in characteristic.subscribedCentrals) {
            if ([central.identifier.UUIDString isEqualToString:@(address)]) {
                result = [radio.peripheralManager updateValue:[NSData dataWithBytes:bytes length:size]
                    forCharacteristic:characteristic onSubscribedCentrals:@[central]] ? 1 : 0;
                break;
            }
        }
    };
    if (NSThread.isMainThread) send();
    else dispatch_sync(dispatch_get_main_queue(), send);
    return result;
}

size_t plain_macos_ble_write_limit(void) {
    return radio.writeLimit;
}

void plain_macos_ble_set_gatt(PlainBleSubscribe subscribe, PlainBleGattWrite write,
        PlainBleUnsubscribe unsubscribe, PlainBleNotifyReady ready) {
    if (!radio) {
        radio = [PlainBleRadio new];
        radio.discovered = [NSMutableDictionary dictionary];
        radio.links = [NSMutableDictionary dictionary];
    }
    radio.gattSubscribe = subscribe;
    radio.gattWrite = write;
    radio.gattUnsubscribe = unsubscribe;
    radio.notifyReady = ready;
}

void plain_macos_ble_send(uint64_t operation, const char *address, uint64_t generation, const void *bytes, size_t size) {
    PlainLink *link = radio.links[@(address)];
    if (!link || link.connection != generation) {
        if (operation) radio.completion(operation, 0);
        return;
    }
    if (!size) {
        [radio.links removeObjectForKey:@(address)];
        [link close];
        if (operation) radio.completion(operation, 1);
        return;
    }
    NSData *data = [NSData dataWithBytes:bytes length:size];
    if (![link enqueue:data operation:operation]) radio.completion(operation, 0);
}

void plain_macos_ble_disconnect(uint64_t connection) {
    if (radio.connection == connection) [radio closePeer];
}

void plain_macos_ble_advertise(uint64_t operation, const char *service, const char *psm) {
    [radio unpublish];
    if (!service) {
        radio.completion(operation, 1);
        return;
    }
    if (radio.peripheralManager.state != CBManagerStatePoweredOn) {
        radio.completion(operation, 0);
        return;
    }
    radio.advertisedService = [CBUUID UUIDWithString:@(service)];
    radio.publishedPsmUUID = [CBUUID UUIDWithString:@(psm)];
    radio.publishing = operation;
    if (@available(macOS 10.14, *)) [radio.peripheralManager publishL2CAPChannelWithEncryption:NO];
    else [radio publishService:radio.peripheralManager];
}

void plain_macos_ble_shutdown(void) {
    plain_macos_ble_stop();
    [radio closePeer];
    [radio unpublish];
    radio.peripheralManager.delegate = nil;
    radio.manager.delegate = nil;
    radio.peripheralManager = nil;
    radio.manager = nil;
}
