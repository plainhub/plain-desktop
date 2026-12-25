#import <CoreBluetooth/CoreBluetooth.h>
#import <objc/runtime.h>
#import "../../../../src/host/macos_ble.m"

static CBManagerAuthorization authorization;
static NSUInteger peripheralStarts, centralStarts, stateReports, scanStarts;
static BOOL peripheralPowerAlertDisabled;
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
    return self;
}
- (void)scanForPeripheralsWithServices:(NSArray *)services options:(NSDictionary *)options {
    self.scanning = YES;
    scanStarts++;
}
- (void)stopScan { self.scanning = NO; }
@end

static CBManagerAuthorization fakeAuthorization(id cls, SEL sel) { return authorization; }
static __attribute__((ns_returns_retained)) id fakePeripheral(id cls, SEL sel, NSZone *zone) { return [TestPeripheral alloc]; }
static __attribute__((ns_returns_retained)) id fakeCentral(id cls, SEL sel, NSZone *zone) { return [TestCentral alloc]; }

static void stateChanged(NSInteger state) { stateReports++; }
static bool sighting(const char *peer, const char *service) { return false; }
static void bytes(uint64_t connection, const void *data, size_t size) {}
static void completed(uint64_t operation, size_t value) {}
static void available(bool ready) { [availabilityReports addObject:@(ready)]; }
static void peripheralBytes(const char *address, const void *data, size_t size) {}
static bool opened(const char *address) { return false; }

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

        // Startup must never request permission or allocate a central scanner.
        for (NSNumber *state in @[@(CBManagerAuthorizationNotDetermined), @(CBManagerAuthorizationDenied), @(CBManagerAuthorizationRestricted)]) {
            authorization = state.integerValue;
            start(false);
            CHECK(peripheralStarts == 0 && centralStarts == 0 && availabilityReports.count == 0);
        }

        // An already authorized cold start must report receive availability without scanning.
        authorization = CBManagerAuthorizationAllowedAlways;
        start(false);
        CHECK(peripheralStarts == 1 && centralStarts == 0 && scanStarts == 0 && peripheralPowerAlertDisabled);
        [radio peripheralManagerDidUpdateState:radio.peripheralManager];
        CHECK([availabilityReports isEqualToArray:@[@YES]] && stateReports == 0);

        // Bluetooth power changes must report availability again, with no new scanner.
        TestPeripheral *peripheral = (id)radio.peripheralManager;
        peripheral.state = CBManagerStatePoweredOff;
        [radio peripheralManagerDidUpdateState:radio.peripheralManager];
        peripheral.state = CBManagerStatePoweredOn;
        [radio peripheralManagerDidUpdateState:radio.peripheralManager];
        CHECK([availabilityReports isEqualToArray:(@[@YES, @NO, @YES])]);
        CHECK(centralStarts == 0 && scanStarts == 0);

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
