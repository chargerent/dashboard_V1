import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base:'/portal/',
  cacheDir:'.codex-tmp/card-layout-qa-vite',
  resolve:{dedupe:['react','react-dom']},
  plugins:[react()],
  server:{
    host:'127.0.0.1',
    port:4175,
    strictPort:true,
    watch:{ignored:['**/.codex-tmp/**','**/dist/**']},
    proxy:{
      '/portal/local-android/stripe-ui':{
        target:'http://127.0.0.1:8765',
        rewrite:path=>path.replace('/portal/local-android/','/api/'),
      },
    },
  },
});
