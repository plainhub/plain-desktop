#import <Foundation/Foundation.h>
#import <IOKit/IOKitLib.h>
#import <IOUSBHost/IOUSBHost.h>

typedef void (*UsbDeviceVisitor)(void *, uint64_t, uint32_t, bool, uint32_t, const char *, const char *);
typedef void (*UsbTransferCompletion)(void *, int32_t, const uint8_t *, uint32_t);

static NSNumber *number(io_service_t entry, CFStringRef key) {
    id value = CFBridgingRelease(IORegistryEntryCreateCFProperty(entry, key, kCFAllocatorDefault, 0));
    return [value isKindOfClass:NSNumber.class] ? value : nil;
}

static NSString *string(io_service_t entry, CFStringRef key) {
    id value = CFBridgingRelease(IORegistryEntryCreateCFProperty(entry, key, kCFAllocatorDefault, 0));
    return [value isKindOfClass:NSString.class] ? value : nil;
}

extern bool plain_usb_mode_known(uint8_t cls, uint8_t sub, uint8_t proto);
extern bool plain_usb_accessory(uint16_t vendor, uint16_t product);
extern bool plain_usb_interface(bool accessory, uint8_t cls, uint8_t sub, uint8_t protocol);

static bool matches_interface(io_service_t interface, bool accessory) {
    if (!IOObjectConformsTo(interface, "IOUSBHostInterface")) return false;
    NSNumber *protocol = number(interface, CFSTR("bInterfaceProtocol"));
    return protocol && plain_usb_interface(accessory,
        number(interface, CFSTR("bInterfaceClass")).unsignedCharValue,
        number(interface, CFSTR("bInterfaceSubClass")).unsignedCharValue,
        protocol.unsignedCharValue);
}

static void interfaces_matched(void *context, io_iterator_t iterator) {
    @autoreleasepool {
        bool found = false;
        io_service_t interface;
        while ((interface = IOIteratorNext(iterator))) {
            found |= matches_interface(interface, false) || matches_interface(interface, true);
            IOObjectRelease(interface);
        }
        if (found) ((void (*)(void))context)();
    }
}

static void interfaces_removed(void *context, io_iterator_t iterator) {
    io_service_t interface;
    while ((interface = IOIteratorNext(iterator))) IOObjectRelease(interface);
    ((void (*)(void))context)();
}

bool plain_usb_watch(void (*attached)(void)) {
    // The app installs one process-wide listener at startup.
    static IONotificationPortRef port;
    static io_iterator_t iterator;
    port = IONotificationPortCreate(MACH_PORT_NULL);
    if (!port) return false;
    if (IOServiceAddMatchingNotification(port, kIOFirstMatchNotification,
            IOServiceMatching("IOUSBHostInterface"), interfaces_matched, (void *)attached,
            &iterator) != KERN_SUCCESS) {
        IONotificationPortDestroy(port);
        return false;
    }
    static io_iterator_t removed;
    if (IOServiceAddMatchingNotification(port, kIOTerminatedNotification,
            IOServiceMatching("IOUSBHostDevice"), interfaces_removed, (void *)attached,
            &removed) != KERN_SUCCESS) {
        IOObjectRelease(iterator);
        IONotificationPortDestroy(port);
        return false;
    }
    interfaces_removed((void *)attached, removed);
    interfaces_matched((void *)attached, iterator);
    IONotificationPortSetDispatchQueue(port, dispatch_get_main_queue());
    return true;
}

static io_service_t find_interface(io_service_t device, bool accessory) {
    io_iterator_t children;
    if (IORegistryEntryGetChildIterator(device, kIOServicePlane, &children)) return 0;
    io_service_t child;
    while ((child = IOIteratorNext(children))) {
        if (matches_interface(child, accessory)) break;
        IOObjectRelease(child);
    }
    IOObjectRelease(children);
    return child;
}

static bool accessory_device(io_service_t entry) {
    return plain_usb_accessory(number(entry, CFSTR("idVendor")).unsignedShortValue,
        number(entry, CFSTR("idProduct")).unsignedShortValue);
}

static io_service_t device_with_id(uint64_t id) {
    io_service_t entry = IOServiceGetMatchingService(MACH_PORT_NULL, IORegistryEntryIDMatching(id));
    if (entry && !IOObjectConformsTo(entry, "IOUSBHostDevice")) {
        IOObjectRelease(entry);
        return 0;
    }
    return entry;
}

// Inspect all sibling interfaces: ADB can coexist with USB tethering or MTP.
static uint32_t interface_hint(io_service_t device) {
    io_iterator_t children;
    if (IORegistryEntryGetChildIterator(device, kIOServicePlane, &children)) return 0;
    io_service_t child;
    uint32_t hint = 0;
    while ((child = IOIteratorNext(children))) {
        if (IOObjectConformsTo(child, "IOUSBHostInterface")) {
            uint32_t cls = number(child, CFSTR("bInterfaceClass")).unsignedCharValue;
            uint32_t sub = number(child, CFSTR("bInterfaceSubClass")).unsignedCharValue;
            uint32_t proto = number(child, CFSTR("bInterfaceProtocol")).unsignedCharValue;
            uint32_t candidate = (cls << 16) | (sub << 8) | proto;
            if (plain_usb_mode_known(cls, sub, proto)) hint = candidate;
        }
        IOObjectRelease(child);
    }
    IOObjectRelease(children);
    return hint;
}

int32_t plain_usb_each_device(void *context, UsbDeviceVisitor visit) {
    if (!__builtin_available(macOS 10.15, *)) { return 0; }
    @autoreleasepool {
        io_iterator_t devices;
        const kern_return_t result = IOServiceGetMatchingServices(
            MACH_PORT_NULL, IOServiceMatching("IOUSBHostDevice"), &devices);
        if (result != KERN_SUCCESS) return result;
        io_service_t entry;
        while ((entry = IOIteratorNext(devices))) {
            @autoreleasepool {
                NSString *name = string(entry, CFSTR("USB Product Name"));
                uint64_t id = 0;
                uint32_t location = number(entry, CFSTR("locationID")).unsignedIntValue;
                bool accessory = accessory_device(entry);
                if (number(entry, CFSTR("idVendor")).unsignedShortValue != 0x05ac && name.length && location && !IORegistryEntryGetRegistryEntryID(entry, &id)) {
                    io_service_t interface = find_interface(entry, accessory);
                    if (interface) {
                        IOObjectRelease(interface);
                        NSString *serial = string(entry, CFSTR("USB Serial Number"));
                        visit(context, id, location, accessory, interface_hint(entry), name.UTF8String, serial.UTF8String);
                    }
                }
                IOObjectRelease(entry);
            }
        }
        IOObjectRelease(devices);
        return 0;
    }
}

void *plain_usb_open_device(uint64_t id) {
    if (!__builtin_available(macOS 10.15, *)) { return NULL; }
    @autoreleasepool {
        io_service_t entry = device_with_id(id);
        if (!entry) return NULL;
        NSError *error = nil;
        IOUSBHostObject *device = [[IOUSBHostDevice alloc] initWithIOService:entry
            options:IOUSBHostObjectInitOptionsNone queue:nil error:&error interestHandler:nil];
        // Composite drivers can own the device while an interface still exposes endpoint zero.
        if (!device && error.code == kIOReturnExclusiveAccess) {
            io_iterator_t children;
            if (IORegistryEntryGetChildIterator(entry, kIOServicePlane, &children) == KERN_SUCCESS) {
                io_service_t child;
                while (!device && (child = IOIteratorNext(children))) {
                    if (IOObjectConformsTo(child, "IOUSBHostInterface")) {
                        device = [[IOUSBHostInterface alloc] initWithIOService:child
                            options:IOUSBHostObjectInitOptionsNone queue:nil error:NULL interestHandler:nil];
                    }
                    IOObjectRelease(child);
                }
                IOObjectRelease(children);
            }
        }
        IOObjectRelease(entry);
        return (__bridge_retained void *)device;
    }
}

void plain_usb_close_device(void *raw) {
    @autoreleasepool {
        IOUSBHostObject *device = (__bridge_transfer IOUSBHostObject *)raw;
        [device destroy];
    }
}

int32_t plain_usb_control(void *raw, bool input, uint8_t request, uint16_t index,
                          uint8_t *bytes, uint16_t length) {
    @autoreleasepool {
        IOUSBHostObject *device = (__bridge IOUSBHostObject *)raw;
        IOUSBDeviceRequest setup = { .bmRequestType = input ? 0xc0 : 0x40,
            .bRequest = request, .wIndex = index, .wLength = length };
        NSMutableData *data = length ? [NSMutableData dataWithBytes:bytes length:length] : nil;
        NSUInteger count = 0;
        if (![device sendDeviceRequest:setup data:data bytesTransferred:&count completionTimeout:2 error:NULL]
            || count > length) return -1;
        if (input && count) memcpy(bytes, data.bytes, count);
        return (int32_t)count;
    }
}

@interface PlainUsbPort : NSObject
@property (strong) IOUSBHostInterface *interface;
@property (strong) IOUSBHostPipe *input;
@property (strong) IOUSBHostPipe *output;
@property (nonatomic) NSTimeInterval writeTimeout;
@end
@implementation PlainUsbPort
- (void)dealloc {
    [_interface destroy];
}
@end

void *plain_usb_open_port(uint64_t id, uint16_t *outputPacketSize) {
    if (!__builtin_available(macOS 10.15, *)) { return NULL; }
    @autoreleasepool {
        io_service_t entry = device_with_id(id);
        if (!entry) return NULL;
        io_service_t child = accessory_device(entry) ? find_interface(entry, true) : 0;
        IOObjectRelease(entry);
        if (!child) return NULL;
        PlainUsbPort *port = [PlainUsbPort new];
        port.interface = [[IOUSBHostInterface alloc] initWithIOService:child
            options:IOUSBHostObjectInitOptionsNone queue:nil error:NULL interestHandler:nil];
        IOObjectRelease(child);
        if (!port.interface) return NULL;
        const IOUSBEndpointDescriptor *endpoint = NULL;
        while ((endpoint = IOUSBGetNextEndpointDescriptor(port.interface.configurationDescriptor,
                port.interface.interfaceDescriptor, (const IOUSBDescriptorHeader *)endpoint))) {
            if ((endpoint->bmAttributes & 3) != 2) continue;
            uint8_t address = endpoint->bEndpointAddress;
            if (address & 0x80) port.input = [port.interface copyPipeWithAddress:address error:NULL];
            else {
                port.output = [port.interface copyPipeWithAddress:address error:NULL];
                *outputPacketSize = endpoint->wMaxPacketSize & 0x7ff;
            }
        }
        if (!port.input || !port.output || *outputPacketSize < 2) return NULL;
        return (__bridge_retained void *)port;
    }
}

void plain_usb_close_port(void *raw) {
    @autoreleasepool {
        PlainUsbPort *port = (__bridge_transfer PlainUsbPort *)raw;
        [port.input abortWithOption:IOUSBHostAbortOptionSynchronous error:NULL];
        [port.output abortWithOption:IOUSBHostAbortOptionSynchronous error:NULL];
        [port.interface destroy];
        port.interface = nil;
    }
}

bool plain_usb_submit(void *raw, bool input, const uint8_t *bytes, uint32_t length,
                      void *context, UsbTransferCompletion complete) {
    @autoreleasepool {
        PlainUsbPort *port = (__bridge PlainUsbPort *)raw;
        IOUSBHostPipe *pipe = input ? port.input : port.output;
        NSMutableData *data = input ? [NSMutableData dataWithLength:length]
                                    : [NSMutableData dataWithBytes:bytes length:length];
        // Android may wait for user authorization before reading the first handshake packet.
        NSTimeInterval timeout = input ? 0 : port.writeTimeout;
        if (!input) port.writeTimeout = 12;
        return [pipe enqueueIORequestWithData:data completionTimeout:timeout error:NULL
            completionHandler:^(IOReturn status, NSUInteger count) {
                if (status == KERN_SUCCESS && (count > length || (!input && count != length))) {
                    status = kIOReturnUnderrun;
                }
                complete(context, status, input && status == KERN_SUCCESS ? data.bytes : NULL,
                    status == KERN_SUCCESS ? (uint32_t)count : 0);
            }];
    }
}
