#import "SlateDecoder.h"
#if __has_include(<sherpa-onnx/c-api/c-api.h>)
#import <sherpa-onnx/c-api/c-api.h>
#elif __has_include(<sherpa_onnx/c-api.h>)
#import <sherpa_onnx/c-api.h>
#else
#import "c-api.h"
#endif

@implementation SlateDecoder {
  const SherpaOnnxOnlineRecognizer *_engine;
  const SherpaOnnxOnlineStream *_stream;
}

- (instancetype)initWithDirectory:(NSString *)dir {
  if (!(self = [super init])) return nil;
  SherpaOnnxOnlineRecognizerConfig config = {0};
  config.feat_config.sample_rate = 16000;
  config.feat_config.feature_dim = 80;
  config.model_config.transducer.encoder = [dir stringByAppendingPathComponent:@"encoder.onnx"].UTF8String;
  config.model_config.transducer.decoder = [dir stringByAppendingPathComponent:@"decoder.onnx"].UTF8String;
  config.model_config.transducer.joiner = [dir stringByAppendingPathComponent:@"joiner.onnx"].UTF8String;
  config.model_config.tokens = [dir stringByAppendingPathComponent:@"tokens.txt"].UTF8String;
  config.model_config.num_threads = 2;
  config.model_config.provider = "cpu";
  config.decoding_method = "modified_beam_search";
  config.max_active_paths = 4;
  config.blank_penalty = 0.6f;
  _engine = SherpaOnnxCreateOnlineRecognizer(&config);
  if (!_engine) return nil;
  _stream = SherpaOnnxCreateOnlineStream(_engine);
  return _stream ? self : nil;
}

- (NSString *)feed:(NSData *)data rate:(int)rate final:(BOOL)final {
  if (data.length) SherpaOnnxOnlineStreamAcceptWaveform(_stream, rate, data.bytes, (int)(data.length / sizeof(float)));
  if (final) {
    int count = rate * 3 / 2;
    NSData *tail = [NSMutableData dataWithLength:sizeof(float) * count];
    SherpaOnnxOnlineStreamAcceptWaveform(_stream, rate, tail.bytes, count);
    SherpaOnnxOnlineStreamInputFinished(_stream);
  }
  while (SherpaOnnxIsOnlineStreamReady(_engine, _stream)) SherpaOnnxDecodeOnlineStream(_engine, _stream);
  const SherpaOnnxOnlineRecognizerResult *result = SherpaOnnxGetOnlineStreamResult(_engine, _stream);
  if (!result) return @"";
  NSString *text = result->text ? [NSString stringWithUTF8String:result->text] : @"";
  SherpaOnnxDestroyOnlineRecognizerResult(result);
  return text ?: @"";
}
- (void)dealloc {
  if (_stream) SherpaOnnxDestroyOnlineStream(_stream);
  if (_engine) SherpaOnnxDestroyOnlineRecognizer(_engine);
}
@end
