import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
  },
  server: {
	  allowedHosts: ["ubuntu-4gb-nbg1-1.taila2aba5.ts.net"]
  }
});
