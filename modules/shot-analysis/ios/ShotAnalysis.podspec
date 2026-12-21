Pod::Spec.new do |s|
  s.name           = 'ShotAnalysis'
  s.version        = '0.1.0'
  s.summary        = 'Shot detection for Slate'
  s.description    = 'Frame timestamps and shot changes for Slate.'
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
