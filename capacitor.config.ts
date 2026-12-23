import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.allprominentgh.hoodpro',
  appName: 'HOOD PRO',
  webDir: 'out',
  android: { allowMixedContent: false },
  server: { androidScheme: 'https' },
};

export default config;
