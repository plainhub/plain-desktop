#import "../../../src/host/macos_notification.m"
#include <assert.h>

int main(void) {
    @autoreleasepool {
        if (@available(macOS 10.14, *)) {
            assert(permission(UNAuthorizationStatusNotDetermined) == -1);
            assert(permission(UNAuthorizationStatusDenied) == 0);
            assert(permission(UNAuthorizationStatusAuthorized) == 1);
            assert(permission(UNAuthorizationStatusProvisional) == 1);

            NSString *title = @"Pairing \"Request\"";
            NSString *body = @"a & <b>\n中文";
            UNNotificationRequest *first = notification(title, body);
            assert([first.content.title isEqualToString:title]);
            assert([first.content.body isEqualToString:body]);
            assert(!first.trigger && !first.content.sound);
            UNNotificationRequest *second = notification(title, @"");
            assert(!second.content.body.length);
            assert(![first.identifier isEqualToString:second.identifier]);
        }
        bool app = bundled();
        dispatch_semaphore_t finished = dispatch_semaphore_create(0);
        plain_notification_permission(false, ^(int32_t status, NSString *error) {
            assert(!error);
            assert(app ? status >= -1 && status <= 1 : status == 1);
            dispatch_semaphore_signal(finished);
        });
        assert(dispatch_semaphore_wait(finished, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0);
    }
}
