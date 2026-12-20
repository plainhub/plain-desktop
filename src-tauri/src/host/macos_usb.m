#import <Foundation/Foundation.h>
#import <IOKit/IOKitLib.h>
#import <IOUSBHost/IOUSBHost.h>

typedef void (*UsbDeviceVisitor)(void *, uint64_t, uint32_t, bool, const char *, const char *);
typedef void (*UsbTransferCompletion)(void *, int32_t, const uint8_t *, uint32_t);

static NSNumber *number(io_service_t entry, CFStringRef key) {
    id value = CFBridgingRelease(IORegistryEntryCreateCFProperty(entry, key, kCFAllocatorDefault, 0));
    return [value isKindOfClass:NSNumber.class] ? value : nil;
}

static NSString *string(io_service_t entry, CFStringRef key) {
    id value = CFBridgingRelease(IORegistryEntryCreateCFProperty(entry, key, kCFAllocatorDefault, 0));
    return [value isKindOfClass:NSString.class] ? value : nil;
}

static bool accessory_interface(io_service_t interface) {
    return IOObjectConformsTo(interface, "IOUSBHostInterface") &&
        number(interface, CFSTR("bInterfaceClass")).intValue == 255 &&
        number(interface, CFSTR("bInterfaceSubClass")).intValue == 255 &&
        [number(interface, CFSTR("bInterfaceProtocol")) isEqualToNumber:@0];
}

static bool phone_interface(io_service_t interface) {
    if (!IOObjectConformsTo(interface, "IOUSBHostInterface")) return false;
    int cls = number(interface, CFSTR("bInterfaceClass")).intValue;
    int sub = number(interface, CFSTR("bInterfaceSubClass")).intValue;
    int protocol = number(interface, CFSTR("bInterfaceProtocol")).intValue;
    // PTP/MTP or ADB. AOA support is negotiated only after explicit selection.
    return (cls == 6 && sub == 1 && protocol == 1) ||
        (cls == 255 && sub == 66 && protocol == 1);
}

static void interfaces_matched(void *context, io_iterator_t iterator) {
    @autoreleasepool {
        bool found = false;
        io_service_t interface;
        while ((interface = IOIteratorNext(iterator))) {
            found |= phone_interface(interface) || accessory_interface(interface);
            IOObjectRelease(interface);
        }
        if (found) ((void (*)(void))context)();
    }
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
    interfaces_matched((void *)attached, iterator);
    IONotificationPortSetDispatchQueue(port, dispatch_get_main_queue());
    return true;
}

static io_service_t find_interface(io_service_t device, bool (*matches)(io_service_t)) {
    io_iterator_t children;
    if (IORegistryEntryGetChildIterator(device, kIOServicePlane, &children)) return 0;
    io_service_t child;
    while ((child = IOIteratorNext(children))) {
        if (matches(child)) break;
        IOObjectRelease(child);
    }
    IOObjectRelease(children);
    return child;
}

static bool accessory_device(io_service_t entry) {
    int product = number(entry, CFSTR("idProduct")).intValue;
    return number(entry, CFSTR("idVendor")).intValue == 0x18d1 &&
        (product == 0x2d00 || product == 0x2d01);
}

static io_service_t device_with_id(uint64_t id) {
    io_service_t entry = IOServiceGetMatchingService(MACH_PORT_NULL, IORegistryEntryIDMatching(id));
    if (entry && !IOObjectConformsTo(entry, "IOUSBHostDevice")) {
        IOObjectRelease(entry);
        return 0;
    }
    return entry;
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
                if (name.length && location && !IORegistryEntryGetRegistryEntryID(entry, &id)) {
                    io_service_t interface = find_interface(entry, accessory ? accessory_interface : phone_interface);
                    if (interface) {
                        IOObjectRelease(interface);
                        NSString *serial = string(entry, CFSTR("USB Serial Number"));
                        visit(context, id, location, accessory, name.UTF8String, serial.UTF8String);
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
        io_service_t child = accessory_device(entry) ? find_interface(entry, accessory_interface) : 0;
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
        return [pipe enqueueIORequestWithData:data completionTimeout:input ? 0 : 12 error:NULL
            completionHandler:^(IOReturn status, NSUInteger count) {
                if (status == KERN_SUCCESS && (count > length || (!input && count != length))) {
                    status = kIOReturnUnderrun;
                }
                complete(context, status, input && status == KERN_SUCCESS ? data.bytes : NULL,
                    status == KERN_SUCCESS ? (uint32_t)count : 0);
            }];
    }
}
