#import <CoreBluetooth/CoreBluetooth.h>
#import <objc/runtime.h>
#import "../../../../src/host/macos_ble.m"

static CBManagerAuthorization authorization;
static NSUInteger peripheralStarts, centralStarts, stateReports, scanStarts;
static BOOL peripheralPowerAlertDisabled, centralPowerAlertDisabled, acceptChannel;
static NSInteger lastCentralState;
static NSMutableArray<NSNumber *> *availabilityReports;

@interface TestPeripheral : NSObject
@property(nonatomic, weak) id<CBPeripheralManagerDelegate> delegate;
@property(nonatomic) CBManagerState state;
@end

@implementation TestPeripheral
- (instancetype)initWithDelegate:(id)delegate queue:(dispatch_queue_t)queue options:(NSDictionary *)options {
    self = [super init];
    self.delegate = delegate;
    self.state = CBManagerStatePoweredOn;
    peripheralStarts++;
    peripheralPowerAlertDisabled = [options[CBPeripheralManagerOptionShowPowerAlertKey] isEqual:@NO];
    return self;
}
- (void)stopAdvertising {}
- (void)removeAllServices {}
- (void)unpublishL2CAPChannel:(CBL2CAPPSM)psm {}
@end

@interface TestCentral : NSObject
@property(nonatomic, weak) id<CBCentralManagerDelegate> delegate;
@property(nonatomic) CBManagerState state;
@property(nonatomic, getter=isScanning) BOOL scanning;
@end

@implementation TestCentral
- (instancetype)initWithDelegate:(id)delegate queue:(dispatch_queue_t)queue options:(NSDictionary *)options {
    self = [super init];
    self.delegate = delegate;
    self.state = CBManagerStatePoweredOn;
    centralStarts++;
    centralPowerAlertDisabled = [options[CBCentralManagerOptionShowPowerAlertKey] isEqual:@NO];
    return self;
}
- (void)scanForPeripheralsWithServices:(NSArray *)services options:(NSDictionary *)options {
    self.scanning = YES;
    scanStarts++;
}
- (void)stopScan { self.scanning = NO; }
@end

@interface TestPeer : NSObject
@property(nonatomic, strong) NSUUID *identifier;
@end
@implementation TestPeer
@end

@interface TestChannel : NSObject
@property(nonatomic, strong) TestPeer *peer;
@property(nonatomic, strong) NSInputStream *inputStream;
@property(nonatomic, strong) NSOutputStream *outputStream;
@end
@implementation TestChannel
- (instancetype)init {
    self = [super init];
    self.peer = [TestPeer new];
    self.peer.identifier = [NSUUID UUID];
    self.inputStream = [NSInputStream inputStreamWithData:[NSData data]];
    self.outputStream = [NSOutputStream outputStreamToMemory];
    return self;
}
@end

static CBManagerAuthorization fakeAuthorization(id cls, SEL sel) { return authorization; }
static __attribute__((ns_returns_retained)) id fakePeripheral(id cls, SEL sel, NSZone *zone) { return [TestPeripheral alloc]; }
static __attribute__((ns_returns_retained)) id fakeCentral(id cls, SEL sel, NSZone *zone) { return [TestCentral alloc]; }

static void stateChanged(NSInteger state) { stateReports++; lastCentralState = state; }
static bool sighting(const char *peer, const char *service) { return false; }
static void bytes(uint64_t connection, const void *data, size_t size) {}
static void completed(uint64_t operation, size_t value) {}
static void available(bool ready) { [availabilityReports addObject:@(ready)]; }
static void peripheralBytes(uint64_t generation, const void *data, size_t size) {}
static uint64_t nextGeneration;
static uint64_t opened(const char *address) { return acceptChannel ? ++nextGeneration : 0; }

static void start(bool scan) {
    plain_macos_ble_start(scan, stateChanged, sighting, bytes, completed, available, peripheralBytes, opened);
}

#define CHECK(expr) do { if (!(expr)) { fprintf(stderr, "Failed: %s\n", #expr); return 1; } } while (0)

int main(void) {
    @autoreleasepool {
        availabilityReports = [NSMutableArray array];
        class_replaceMethod(object_getClass(CBManager.class), @selector(authorization), (IMP)fakeAuthorization, "q@:");
        class_replaceMethod(object_getClass(CBPeripheralManager.class), @selector(allocWithZone:), (IMP)fakePeripheral, "@@:^v");
        class_replaceMethod(object_getClass(CBCentralManager.class), @selector(allocWithZone:), (IMP)fakeCentral, "@@:^v");

        // Startup without prior authorization must never request permission or allocate managers.
        for (NSNumber *state in @[@(CBManagerAuthorizationNotDetermined), @(CBManagerAuthorizationDenied), @(CBManagerAuthorizationRestricted)]) {
            authorization = state.integerValue;
            start(false);
            CHECK(peripheralStarts == 0 && centralStarts == 0 && availabilityReports.count == 0);
        }

        // Authorized cold start must report both roles' availability without scanning.
        authorization = CBManagerAuthorizationAllowedAlways;
        start(false);
        CHECK(peripheralStarts == 1 && centralStarts == 1 && scanStarts == 0);
        CHECK(peripheralPowerAlertDisabled && centralPowerAlertDisabled);
        [radio peripheralManagerDidUpdateState:radio.peripheralManager];
        [radio centralManagerDidUpdateState:radio.manager];
        CHECK([availabilityReports isEqualToArray:@[@YES]]);
        CHECK(stateReports == 1 && lastCentralState == CBManagerStatePoweredOn && scanStarts == 0);

        // Bluetooth power changes must report availability again without starting a scan.
        TestPeripheral *peripheral = (id)radio.peripheralManager;
        peripheral.state = CBManagerStatePoweredOff;
        [radio peripheralManagerDidUpdateState:radio.peripheralManager];
        peripheral.state = CBManagerStatePoweredOn;
        [radio peripheralManagerDidUpdateState:radio.peripheralManager];
        CHECK([availabilityReports isEqualToArray:(@[@YES, @NO, @YES])]);
        TestCentral *central = (id)radio.manager;
        central.state = CBManagerStatePoweredOff;
        [radio centralManagerDidUpdateState:radio.manager];
        CHECK(lastCentralState == CBManagerStatePoweredOff);
        central.state = CBManagerStatePoweredOn;
        [radio centralManagerDidUpdateState:radio.manager];
        CHECK(lastCentralState == CBManagerStatePoweredOn && stateReports == 3);
        CHECK(centralStarts == 1 && scanStarts == 0);

        // CoreBluetooth delivers the live connection in a callback. Retain it until
        // the PlainLink is closed, not merely for the duration of that callback.
        __weak TestChannel *weakChannel;
        @autoreleasepool {
            TestChannel *channel = [TestChannel new];
            weakChannel = channel;
            [radio peripheralManager:radio.peripheralManager didOpenL2CAPChannel:(id)channel error:nil];
            CHECK(radio.links.count == 0); // Rejected sessions must not open streams.
        }
        CHECK(weakChannel == nil);
        acceptChannel = YES;
        @autoreleasepool {
            TestChannel *channel = [TestChannel new];
            weakChannel = channel;
            [radio peripheralManager:radio.peripheralManager didOpenL2CAPChannel:(id)channel error:nil];
            CHECK(radio.links.count == 1); // The request was accepted, not rejected.
        }
        CHECK(weakChannel != nil);
        NSString *address = radio.links.allKeys.firstObject;
        uint64_t oldGeneration = radio.links[address].connection;
        @autoreleasepool {
            TestChannel *replacement = [TestChannel new];
            replacement.peer.identifier = [[NSUUID alloc] initWithUUIDString:address];
            [radio peripheralManager:radio.peripheralManager didOpenL2CAPChannel:(id)replacement error:nil];
            CHECK(radio.links[address].connection != oldGeneration);
        }
        CHECK(weakChannel == nil);
        uint64_t generation = radio.links[address].connection;
        plain_macos_ble_send(0, address.UTF8String, oldGeneration, NULL, 0);
        CHECK(radio.links[address].connection == generation);
        plain_macos_ble_send(0, address.UTF8String, generation, NULL, 0);
        CHECK(radio.links.count == 0);
        [radio unpublish];
        CHECK(radio.links.count == 0);

        // Entering and leaving Nearby starts and stops only active scanning.
        start(true);
        CHECK(peripheralStarts == 1 && centralStarts == 1);
        [radio centralManagerDidUpdateState:radio.manager];
        CHECK(scanStarts == 1 && radio.manager.isScanning);
        plain_macos_ble_stop();
        CHECK(!radio.manager.isScanning && radio.peripheralManager == (id)peripheral);
        plain_macos_ble_shutdown();
        CHECK(!radio.manager && !radio.peripheralManager);
        // Before permission exists, an explicit scan must still enter the native permission flow.
        authorization = CBManagerAuthorizationNotDetermined;
        start(true);
        CHECK(peripheralStarts == 2 && centralStarts == 2);
        plain_macos_ble_shutdown();
        printf("macOS BLE lifecycle passed\n");
    }
    return 0;
}
