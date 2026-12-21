Pod::Spec.new do |s|
  s.name = 'OfflineSpeech'
  s.version = '0.1.0'
  s.summary = 'Slate on-device Mandarin dictation'
  s.license = { :type => 'Proprietary' }
  s.author = 'Slate'
  s.homepage = 'https://github.com/pengyuHush/slate'
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.9'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'Accelerate', 'CoreML', 'CoreFoundation'
  s.libraries = 'c++', 'z'
  s.source_files = '*.{h,m,swift}'
  if ENV['SLATE_DEFER_MODEL'] == '1'
    s.vendored_libraries = 'Runtime/libslate_*.a'
  else
    s.vendored_frameworks = 'Runtime/**/*.xcframework'
  end
  s.resource_bundles = { 'SlateSpeech' => ['../model/int8/*.{txt,onnx}', '../model/LICENSE', '../model/NOTICE'] } unless ENV['SLATE_DEFER_MODEL'] == '1'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  raise 'Missing speech assets' unless system('node', File.join(__dir__, '..', 'prepare.mjs'), 'ios', '--check')
end
