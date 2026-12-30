#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

typedef void (^NotificationReply)(int32_t, NSString *);

static bool bundled(void) {
    return NSBundle.mainBundle.bundleIdentifier.length && [NSBundle.mainBundle.bundleURL.pathExtension isEqualToString:@"app"];
}

static int32_t permission(UNAuthorizationStatus status) API_AVAILABLE(macos(10.14)) {
    if (status == UNAuthorizationStatusNotDetermined) return -1;
    return status == UNAuthorizationStatusAuthorized || status == UNAuthorizationStatusProvisional;
}

void plain_notification_permission(bool ask, NotificationReply reply) {
    if (@available(macOS 10.14, *)) {
        if (bundled()) {
            UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
            if (ask) {
                [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert completionHandler:^(BOOL granted, NSError *error) {
                    reply(granted, error.localizedDescription);
                }];
            } else {
                [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                    reply(permission(settings.authorizationStatus), nil);
                }];
            }
            return;
        }
    }
    reply(1, nil);
}

static UNNotificationRequest *notification(NSString *title, NSString *body) API_AVAILABLE(macos(10.14)) {
    UNMutableNotificationContent *content = [UNMutableNotificationContent new];
    content.title = title;
    content.body = body;
    return [UNNotificationRequest requestWithIdentifier:NSUUID.UUID.UUIDString content:content trigger:nil];
}

// macOS 10.13 and unbundled executables cannot use UNUserNotificationCenter.
static void display(NSString *title, NSString *body, NotificationReply reply) {
    NSAppleScript *script = [[NSAppleScript alloc] initWithSource:
        @"on run argv\n display notification (item 2 of argv) with title (item 1 of argv)\nend run"];
    NSAppleEventDescriptor *event = [NSAppleEventDescriptor appleEventWithEventClass:kCoreEventClass
        eventID:kAEOpenApplication targetDescriptor:nil returnID:kAutoGenerateReturnID transactionID:kAnyTransactionID];
    NSAppleEventDescriptor *args = [NSAppleEventDescriptor listDescriptor];
    [args insertDescriptor:[NSAppleEventDescriptor descriptorWithString:title] atIndex:1];
    [args insertDescriptor:[NSAppleEventDescriptor descriptorWithString:body] atIndex:2];
    [event setParamDescriptor:args forKeyword:keyDirectObject];
    NSDictionary *error = nil;
    [script executeAppleEvent:event error:&error];
    reply(1, error[NSAppleScriptErrorMessage]);
}

void plain_notification_send(NSString *title, NSString *body, NotificationReply reply) {
    if (@available(macOS 10.14, *)) {
        if (bundled()) {
            [UNUserNotificationCenter.currentNotificationCenter addNotificationRequest:notification(title, body)
                withCompletionHandler:^(NSError *error) { reply(1, error.localizedDescription); }];
            return;
        }
    }
    dispatch_async(dispatch_get_main_queue(), ^{ display(title, body, reply); });
}
