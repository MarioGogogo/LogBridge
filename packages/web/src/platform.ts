import type { PlatformType } from '@logbridge/protocol';

export const sourcePlatforms = ['webview', 'rn', 'uniapp', 'backend', 'other'] as const;

interface PlatformInfo {
  label: string;
  icon?: string;
  color: string;
}

const platforms: Record<PlatformType, PlatformInfo> = {
  webview: { label: 'H5 / WebView', icon: '/icons/h5.png', color: 'text-orange-700' },
  rn: { label: 'React Native', icon: '/icons/react-native.png', color: 'text-sky-700' },
  uniapp: { label: 'uni-app', icon: '/icons/uni-app.png', color: 'text-emerald-700' },
  backend: { label: '后端服务', color: 'text-slate-600' },
  other: { label: '其他客户端', color: 'text-slate-500' }
};

export function platformInfo(platform: PlatformType): PlatformInfo {
  return Object.hasOwn(platforms, platform) ? platforms[platform] : platforms.other;
}
