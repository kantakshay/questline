import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    restoreMocks: true,
    // Reset each mock's call history between tests, so counts like "called 2 times"
    // only see the current test (restoreMocks alone doesn't clear vi.fn() calls).
    clearMocks: true,
  },
});
