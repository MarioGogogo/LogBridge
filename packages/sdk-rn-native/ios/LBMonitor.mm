#import "LBMonitor.h"
#import <CommonCrypto/CommonDigest.h>
#import <LogBridgeNativeSpec/LogBridgeNativeSpec.h>

@interface LBMonitor () <NSURLSessionTaskDelegate>
@property(nonatomic, strong) NSURL *endpoint;
@property(nonatomic, copy) NSString *token;
@property(nonatomic, strong) NSURL *directory;
@property(nonatomic, strong) NSURLSession *client;
@property(nonatomic, strong) dispatch_queue_t worker;
@property(atomic, copy) NSDictionary *context;
@property(atomic) BOOL paused;
@property(nonatomic) BOOL sending;
- (void)drain;
@property(nonatomic) int retry;
@end

static LBMonitor *monitor;

@implementation LBMonitor
+ (void)startWithEndpoint:(NSURL *)endpoint token:(NSString *)token {
  if (monitor || !endpoint.host.length ||
      [token rangeOfString:@"^[a-zA-Z0-9_-]{16,128}$" options:NSRegularExpressionSearch].location == NSNotFound) return;
  if (![endpoint.scheme isEqual:@"https"] &&
      !([endpoint.scheme isEqual:@"http"] && [@[@"localhost", @"127.0.0.1"] containsObject:endpoint.host])) return;
  LBMonitor *instance = [LBMonitor new];
  instance.endpoint = endpoint;
  instance.token = token;
  instance.worker = dispatch_queue_create("logbridge.upload", DISPATCH_QUEUE_SERIAL);
  instance.context = @{@"sessionId": NSUUID.UUID.UUIDString};
  NSData *scope = [[NSString stringWithFormat:@"%@|%@", endpoint.absoluteString, token] dataUsingEncoding:NSUTF8StringEncoding];
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(scope.bytes, (CC_LONG)scope.length, digest);
  NSMutableString *key = [NSMutableString stringWithString:@"LogBridge-"];
  for (unsigned char byte : digest) [key appendFormat:@"%02x", byte];
  NSURL *base = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
  instance.directory = [base URLByAppendingPathComponent:key isDirectory:YES];
  if (!instance.directory || ![NSFileManager.defaultManager createDirectoryAtURL:instance.directory
      withIntermediateDirectories:YES attributes:nil error:nil]) return;
  [instance.directory setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil];
  NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
  config.timeoutIntervalForRequest = 10;
  instance.client = [NSURLSession sessionWithConfiguration:config delegate:instance delegateQueue:nil];
  monitor = instance;
  [monitor record:@"APP_START" details:@{}];
}

+ (void)selectBundle:(NSString *)source {
  if (!monitor) return;
  monitor.context = @{@"sessionId": monitor.context[@"sessionId"], @"bundleRunId": NSUUID.UUID.UUIDString};
  [monitor record:@"BUNDLE_SELECTED" details:@{@"source":source}];
}

+ (void)captureError:(NSError *)error module:(NSString *)module method:(NSString *)method {
  [monitor record:@"NATIVE_EXCEPTION" details:@{@"module":module, @"method":method, @"code":@(error.code)}];
}

- (void)record:(NSString *)name details:(NSDictionary *)details {
  if (self.paused) return;
  NSMutableDictionary *event = [self.context mutableCopy];
  NSString *eventId = NSUUID.UUID.UUIDString;
  NSDictionary *info = NSBundle.mainBundle.infoDictionary;
  [event addEntriesFromDictionary:@{
    @"schemaVersion":@1, @"platform":@"rn", @"os":@"ios", @"name":name, @"eventId":eventId,
    @"ts":@((long long)(NSDate.date.timeIntervalSince1970 * 1000)), @"details":details,
    @"app":@{@"version":info[@"CFBundleShortVersionString"] ?: @"", @"build":info[@"CFBundleVersion"] ?: @""}
  }];
  dispatch_async(self.worker, ^{
    NSData *data = [NSJSONSerialization dataWithJSONObject:event options:0 error:nil];
    NSURL *file = [self.directory URLByAppendingPathComponent:[eventId stringByAppendingString:@".json"]];
    [data writeToURL:file atomically:YES];
    [self drain];
  });
}

- (void)drain {
  if (self.sending || self.paused) return;
  NSArray<NSURL *> *files = [[NSFileManager.defaultManager contentsOfDirectoryAtURL:self.directory
      includingPropertiesForKeys:@[NSURLContentModificationDateKey] options:NSDirectoryEnumerationSkipsHiddenFiles error:nil]
      sortedArrayUsingComparator:^NSComparisonResult(NSURL *a, NSURL *b) {
    NSDate *first, *second;
    [a getResourceValue:&first forKey:NSURLContentModificationDateKey error:nil];
    [b getResourceValue:&second forKey:NSURLContentModificationDateKey error:nil];
    return [first compare:second];
  }];
  if (!files.count) return;
  NSUInteger index = files.count > 500 ? files.count - 500 : 0;
  for (NSUInteger i = 0; i < index; i++) [NSFileManager.defaultManager removeItemAtURL:files[i] error:nil];
  NSURL *file = files[index];
  NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:self.endpoint];
  req.HTTPMethod = @"POST";
  req.HTTPBody = [NSData dataWithContentsOfURL:file];
  [req setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
  [req setValue:[@"Bearer " stringByAppendingString:self.token] forHTTPHeaderField:@"Authorization"];
  self.sending = YES;
  [[self.client dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
    dispatch_async(self.worker, ^{
      id reply = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
      BOOL ok = !error && [(NSHTTPURLResponse *)response statusCode] == 200 &&
        [reply isKindOfClass:NSDictionary.class] && [reply[@"ack"] isEqual:file.lastPathComponent.stringByDeletingPathExtension];
      if (ok) ok = [NSFileManager.defaultManager removeItemAtURL:file error:nil];
      self.retry = ok ? 0 : MIN(self.retry + 1, 8);
      int64_t delay = ok ? 0 : ((1 << self.retry) * NSEC_PER_SEC + arc4random_uniform(500000000));
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, delay), self.worker, ^{
        self.sending = NO;
        [self drain];
      });
    });
  }] resume];
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
    completionHandler:(void (^)(NSURLRequest *))completionHandler {
  completionHandler(nil);
}
@end

@interface LBModule : NSObject <NativeLogBridgeSpec>
@end
@implementation LBModule
RCT_EXPORT_MODULE(LogBridgeNative)
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativeLogBridgeSpecJSI>(params);
}
- (NSNumber *)getApiVersion { return @1; }
- (NSString *)getContextJson {
  if (!monitor || monitor.paused) return @"null";
  NSData *data = [NSJSONSerialization dataWithJSONObject:monitor.context options:0 error:nil];
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}
- (void)setPaused:(BOOL)paused {
  if (!monitor) return;
  monitor.paused = paused;
  if (!paused) dispatch_async(monitor.worker, ^{ [monitor drain]; });
}
- (void)recordStage:(NSString *)stage {
  if ([@[@"JS_ENTRY_START", @"JS_FATAL", @"JS_READY"] containsObject:stage]) [monitor record:stage details:@{}];
}
@end
