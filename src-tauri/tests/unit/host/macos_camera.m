#define main camera_service_main
#import "../../../macos-camera/main.m"
#undef main
#include <assert.h>
#include <unistd.h>

@interface TestCameraClient : NSObject
@property(copy) NSString *signingID;
@property pid_t pid;
@end
@implementation TestCameraClient
@end

int main(int argc, char **argv) {
    @autoreleasepool {
        CameraStream *sink = [CameraStream new];
        sink.output = (CMIOExtensionStream *)[NSObject new];
        TestCameraClient *client = [TestCameraClient new];
        client.pid = getpid();
        client.signingID = @"com.ismartcoding.plain.desktop";
        assert(![sink authorizedToStartStreamForClient:(CMIOExtensionClient *)client]);
        assert(!sink.sender);
        if (argc == 2) {
            client.pid = atoi(argv[1]);
            assert(client.pid > 1);
            client.signingID = @"unknown";
            assert([sink authorizedToStartStreamForClient:(CMIOExtensionClient *)client]);
            assert(![sink authorizedToStartStreamForClient:(CMIOExtensionClient *)client]);
            NSError *error = nil;
            assert([sink stopStreamAndReturnError:&error]);
            assert([sink authorizedToStartStreamForClient:(CMIOExtensionClient *)client]);
        }
    }
}
