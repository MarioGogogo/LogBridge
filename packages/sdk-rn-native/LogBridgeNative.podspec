Pod::Spec.new do |s|
  s.name = 'LogBridgeNative'
  s.version = JSON.parse(File.read(File.join(__dir__, 'package.json')))['version']
  s.summary = 'Optional LogBridge native monitoring for React Native'
  s.homepage = 'https://logs.byteyou.top'
  s.license = { :type => 'Proprietary' }
  s.author = 'LogBridge'
  s.source = { :http => "https://registry.npmjs.org/@logbridge/sdk-rn-native/-/sdk-rn-native-#{s.version}.tgz" }
  s.platforms = { :ios => min_ios_version_supported }
  s.source_files = 'ios/*.{h,mm}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  install_modules_dependencies(s)
end
