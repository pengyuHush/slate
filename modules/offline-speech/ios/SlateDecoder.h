#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
@interface SlateDecoder : NSObject
- (nullable instancetype)initWithDirectory:(NSString *)directory;
- (NSString *)feed:(NSData *)data rate:(int)rate final:(BOOL)final;
@end
NS_ASSUME_NONNULL_END
