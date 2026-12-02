#import <CoreBluetooth/CoreBluetooth.h>

typedef void (*PlainBleState)(NSInteger);
typedef bool (*PlainBleAdvertisement)(const char *, const char *);
typedef void (*PlainBleFrame)(uint64_t, const void *, size_t);
typedef void (*PlainBleCompletion)(uint64_t, size_t);
typedef void (*PlainBleAvailability)(bool);
typedef bool (*PlainBleSubscription)(uint64_t, const char *, const char *, size_t);
typedef bool (*PlainBleWrite)(const char *, const char *, const void *, size_t);

@interface PlainBleSubscriber : NSObject
@property(nonatomic) uint64_t token;
@property(nonatomic) CBCentral *central;
@property(nonatomic) CBMutableCharacteristic *characteristic;
@property(nonatomic) uint64_t operation;
@property(nonatomic) NSData *frame;
@end

@implementation PlainBleSubscriber
@end

@interface PlainBleRadio : NSObject <CBCentralManagerDelegate, CBPeripheralDelegate, CBPeripheralManagerDelegate>
@property(nonatomic) CBCentralManager *manager;
@property(nonatomic) CBPeripheral *peer;
@property(nonatomic) CBUUID *service;
@property(nonatomic) CBUUID *target;
@property(nonatomic) NSMutableDictionary<NSUUID *, CBPeripheral *> *discovered;
@property(nonatomic) CBCharacteristic *characteristic;
@property(nonatomic) BOOL scanning;
@property(nonatomic) uint64_t connecting;
@property(nonatomic) uint64_t writing;
@property(nonatomic) uint64_t connection;
@property(nonatomic) PlainBleState stateCallback;
@property(nonatomic) PlainBleAdvertisement advertisementCallback;
@property(nonatomic) PlainBleFrame frameCallback;
@property(nonatomic) PlainBleCompletion completion;
@property(nonatomic) CBPeripheralManager *peripheralManager;
@property(nonatomic) CBMutableService *publishedService;
@property(nonatomic) uint64_t publishing;
@property(nonatomic) uint64_t nextSubscriber;
@property(nonatomic) NSMutableDictionary<NSNumber *, PlainBleSubscriber *> *subscribers;
@property(nonatomic) PlainBleAvailability availability;
@property(nonatomic) PlainBleSubscription subscription;
@property(nonatomic) PlainBleWrite write;
- (void)unpublish;
- (void)flushSubscriber:(PlainBleSubscriber *)subscriber;
@end

static PlainBleRadio *radio;

@implementation PlainBleRadio
- (void)closePeer {
    CBPeripheral *peer = self.peer;
    self.peer = nil;
    self.characteristic = nil;
    uint64_t connecting = self.connecting;
    uint64_t writing = self.writing;
    uint64_t connection = self.connection;
    self.connecting = 0;
    self.writing = 0;
    self.connection = 0;
    peer.delegate = nil;
    if (peer) [self.manager cancelPeripheralConnection:peer];
    if (connecting) self.completion(connecting, false);
    if (writing) self.completion(writing, false);
    if (connection) self.frameCallback(connection, NULL, 0);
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
    if (peer == self.peer) {
        [self closePeer];
    }
}

- (void)peripheral:(CBPeripheral *)peer didDiscoverServices:(NSError *)error {
    if (peer != self.peer) return;
    if (!error) for (CBService *service in peer.services) {
        if ([service.UUID isEqual:self.service]) {
            [peer discoverCharacteristics:@[self.target] forService:service];
            return;
        }
    }
    [self closePeer];
}

- (void)peripheral:(CBPeripheral *)peer didDiscoverCharacteristicsForService:(CBService *)service error:(NSError *)error {
    if (peer != self.peer) return;
    if (!error) for (CBCharacteristic *characteristic in service.characteristics) {
        if ([characteristic.UUID isEqual:self.target]) {
            self.characteristic = characteristic;
            [peer setNotifyValue:YES forCharacteristic:characteristic];
            return;
        }
    }
    [self closePeer];
}

- (void)peripheral:(CBPeripheral *)peer didUpdateNotificationStateForCharacteristic:(CBCharacteristic *)characteristic error:(NSError *)error {
    if (peer != self.peer || characteristic != self.characteristic || !self.connecting) return;
    if (error || !characteristic.isNotifying) {
        [self closePeer];
        return;
    }
    uint64_t operation = self.connecting;
    self.connecting = 0;
    self.completion(operation, [peer maximumWriteValueLengthForType:CBCharacteristicWriteWithoutResponse]);
}

- (void)peripheral:(CBPeripheral *)peer didWriteValueForCharacteristic:(CBCharacteristic *)characteristic error:(NSError *)error {
    if (peer != self.peer || characteristic != self.characteristic || !self.writing) return;
    uint64_t operation = self.writing;
    self.writing = 0;
    self.completion(operation, !error);
}

- (void)peripheral:(CBPeripheral *)peer didUpdateValueForCharacteristic:(CBCharacteristic *)characteristic error:(NSError *)error {
    if (peer == self.peer && characteristic == self.characteristic && !error && characteristic.value.length) {
        self.frameCallback(self.connection, characteristic.value.bytes, characteristic.value.length);
    }
}

- (void)unpublish {
    if (self.peripheralManager.state == CBManagerStatePoweredOn) {
        [self.peripheralManager stopAdvertising];
        [self.peripheralManager removeAllServices];
    }
    for (PlainBleSubscriber *subscriber in self.subscribers.allValues) {
        self.subscription(subscriber.token, subscriber.central.identifier.UUIDString.UTF8String,
            subscriber.characteristic.UUID.UUIDString.UTF8String, 0);
        if (subscriber.operation) self.completion(subscriber.operation, false);
    }
    [self.subscribers removeAllObjects];
    self.publishedService = nil;
    if (self.publishing) {
        self.completion(self.publishing, false);
        self.publishing = 0;
    }
}

- (void)peripheralManagerDidUpdateState:(CBPeripheralManager *)manager {
    if (manager != self.peripheralManager) return;
    BOOL ready = manager.state == CBManagerStatePoweredOn;
    if (!ready) [self unpublish];
    self.availability(ready);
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
    self.completion(operation, true);
}

- (PlainBleSubscriber *)subscriberForCentral:(CBCentral *)central characteristic:(CBCharacteristic *)characteristic {
    for (PlainBleSubscriber *subscriber in self.subscribers.allValues) {
        if ([subscriber.central.identifier isEqual:central.identifier] &&
            subscriber.characteristic == characteristic) return subscriber;
    }
    return nil;
}

- (void)peripheralManager:(CBPeripheralManager *)manager central:(CBCentral *)central
        didSubscribeToCharacteristic:(CBCharacteristic *)characteristic {
    if (manager != self.peripheralManager || characteristic.service != self.publishedService ||
        [self subscriberForCentral:central characteristic:characteristic]) return;
    uint64_t token = ++self.nextSubscriber;
    if (!self.subscription(token, central.identifier.UUIDString.UTF8String,
        characteristic.UUID.UUIDString.UTF8String, central.maximumUpdateValueLength)) return;
    PlainBleSubscriber *subscriber = [PlainBleSubscriber new];
    subscriber.token = token;
    subscriber.central = central;
    subscriber.characteristic = (CBMutableCharacteristic *)characteristic;
    self.subscribers[@(token)] = subscriber;
}

- (void)peripheralManager:(CBPeripheralManager *)manager central:(CBCentral *)central
        didUnsubscribeFromCharacteristic:(CBCharacteristic *)characteristic {
    if (manager != self.peripheralManager) return;
    PlainBleSubscriber *subscriber = [self subscriberForCentral:central characteristic:characteristic];
    if (!subscriber) return;
    [self.subscribers removeObjectForKey:@(subscriber.token)];
    self.subscription(subscriber.token, central.identifier.UUIDString.UTF8String,
        characteristic.UUID.UUIDString.UTF8String, 0);
    if (subscriber.operation) self.completion(subscriber.operation, false);
}

- (void)peripheralManager:(CBPeripheralManager *)manager didReceiveReadRequest:(CBATTRequest *)request {
    request.value = [NSData data];
    [manager respondToRequest:request withResult:request.offset ? CBATTErrorInvalidOffset : CBATTErrorSuccess];
}

- (void)peripheralManager:(CBPeripheralManager *)manager didReceiveWriteRequests:(NSArray<CBATTRequest *> *)requests {
    CBATTRequest *request = requests.firstObject;
    if (!request) return;
    if (manager != self.peripheralManager || request.characteristic.service != self.publishedService ||
        ![self subscriberForCentral:request.central characteristic:request.characteristic]) {
        [manager respondToRequest:request withResult:CBATTErrorWriteNotPermitted];
    } else if (requests.count != 1 || request.offset) {
        [manager respondToRequest:request withResult:CBATTErrorInvalidOffset];
    } else {
        BOOL accepted = self.write(request.central.identifier.UUIDString.UTF8String,
            request.characteristic.UUID.UUIDString.UTF8String, request.value.bytes, request.value.length);
        [manager respondToRequest:request withResult:accepted ? CBATTErrorSuccess : CBATTErrorInvalidAttributeValueLength];
    }
}

- (void)flushSubscriber:(PlainBleSubscriber *)subscriber {
    if (!subscriber.operation) return;
    if ([self.peripheralManager updateValue:subscriber.frame forCharacteristic:subscriber.characteristic
            onSubscribedCentrals:@[subscriber.central]]) {
        uint64_t operation = subscriber.operation;
        subscriber.operation = 0;
        subscriber.frame = nil;
        self.completion(operation, true);
    }
}

- (void)peripheralManagerIsReadyToUpdateSubscribers:(CBPeripheralManager *)manager {
    if (manager != self.peripheralManager) return;
    for (PlainBleSubscriber *subscriber in self.subscribers.allValues) [self flushSubscriber:subscriber];
}
@end

void plain_macos_ble_start(PlainBleState state, PlainBleAdvertisement advertisement,
                          PlainBleFrame frame, PlainBleCompletion completion,
                          PlainBleAvailability availability, PlainBleSubscription subscription, PlainBleWrite write) {
    if (!radio) {
        radio = [PlainBleRadio new];
        radio.discovered = [NSMutableDictionary dictionary];
        radio.subscribers = [NSMutableDictionary dictionary];
        radio.stateCallback = state;
        radio.advertisementCallback = advertisement;
        radio.frameCallback = frame;
        radio.completion = completion;
        radio.availability = availability;
        radio.subscription = subscription;
        radio.write = write;
    }
    radio.scanning = YES;
    if (!radio.manager) {
        radio.manager = [[CBCentralManager alloc] initWithDelegate:radio queue:nil
            options:@{CBCentralManagerOptionShowPowerAlertKey: @NO}];
    } else {
        [radio centralManagerDidUpdateState:radio.manager];
    }
    if (!radio.peripheralManager) {
        radio.peripheralManager = [[CBPeripheralManager alloc] initWithDelegate:radio queue:nil options:nil];
    } else {
        [radio peripheralManagerDidUpdateState:radio.peripheralManager];
    }
}

void plain_macos_ble_stop(void) {
    radio.scanning = NO;
    if (radio.manager.isScanning) [radio.manager stopScan];
}

void plain_macos_ble_connect(uint64_t operation, const char *identifier, const char *service, const char *target) {
    NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:@(identifier)];
    if (!uuid || radio.manager.state != CBManagerStatePoweredOn || radio.peer) {
        radio.completion(operation, false);
        return;
    }
    CBPeripheral *peer = radio.discovered[uuid];
    if (!peer) {
        radio.completion(operation, false);
        return;
    }
    radio.peer = peer;
    radio.connection = operation;
    radio.connecting = operation;
    radio.service = [CBUUID UUIDWithString:@(service)];
    radio.target = [CBUUID UUIDWithString:@(target)];
    peer.delegate = radio;
    [radio.manager connectPeripheral:peer options:nil];
}

void plain_macos_ble_write(uint64_t operation, const void *bytes, size_t size) {
    if (!radio.characteristic || radio.writing || size > [radio.peer maximumWriteValueLengthForType:CBCharacteristicWriteWithResponse]) {
        radio.completion(operation, false);
        return;
    }
    radio.writing = operation;
    [radio.peer writeValue:[NSData dataWithBytes:bytes length:size] forCharacteristic:radio.characteristic
                      type:CBCharacteristicWriteWithResponse];
}

void plain_macos_ble_disconnect(uint64_t connection) {
    if (radio.connection == connection) [radio closePeer];
}

void plain_macos_ble_advertise(uint64_t operation, const char *service, const char *nearby, const char *http) {
    [radio unpublish];
    if (!service) {
        radio.completion(operation, true);
        return;
    }
    if (radio.peripheralManager.state != CBManagerStatePoweredOn) {
        radio.completion(operation, false);
        return;
    }
    CBMutableService *published = [[CBMutableService alloc] initWithType:[CBUUID UUIDWithString:@(service)] primary:YES];
    CBCharacteristicProperties properties = CBCharacteristicPropertyRead | CBCharacteristicPropertyWrite |
        CBCharacteristicPropertyNotify;
    CBAttributePermissions permissions = CBAttributePermissionsReadable | CBAttributePermissionsWriteable;
    published.characteristics = @[
        [[CBMutableCharacteristic alloc] initWithType:[CBUUID UUIDWithString:@(nearby)]
            properties:properties value:nil permissions:permissions],
        [[CBMutableCharacteristic alloc] initWithType:[CBUUID UUIDWithString:@(http)]
            properties:properties value:nil permissions:permissions],
    ];
    radio.publishedService = published;
    radio.publishing = operation;
    [radio.peripheralManager addService:published];
}

void plain_macos_ble_notify(uint64_t operation, uint64_t token, const void *bytes, size_t size) {
    PlainBleSubscriber *subscriber = radio.subscribers[@(token)];
    if (!subscriber || subscriber.operation) {
        radio.completion(operation, false);
        return;
    }
    subscriber.operation = operation;
    subscriber.frame = [NSData dataWithBytes:bytes length:size];
    [radio flushSubscriber:subscriber];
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
