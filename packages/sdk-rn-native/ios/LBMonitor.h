#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
@interface LBMonitor : NSObject
+ (void)startWithEndpoint:(NSURL *)endpoint token:(NSString *)token NS_SWIFT_NAME(start(endpoint:token:));
+ (void)selectBundle:(NSString *)source;
+ (void)captureError:(NSError *)error module:(NSString *)module method:(NSString *)method;
@end
NS_ASSUME_NONNULL_END
