Pod::Spec.new do |s|
  s.name           = 'CaptureKit'
  s.version        = '0.1.0'
  s.summary        = 'AVFoundation capture surface for Slate'
  s.description    = 'Native AVFoundation camera used by the Slate shoot screen on iOS.'
  s.license        = { :type => 'MIT' }
  s.author         = 'slate'
  s.homepage       = 'https://github.com/slate-app/slate'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }
end
