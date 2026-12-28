import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import prefixer from 'postcss-prefix-selector';
import { fileURLToPath } from 'node:url';

// One codebase for the web page and the PC app (they are the same screens):
//   npm run build      -> dist/      (the PC app: ../pc copies it in and Electron loads it)
//   npm run build:web  -> dist-web/  (the web page: demo with a sample company, VITE_DEMO=true)
//
// The business screens (Cockpit, Sales, Purchase, Salesmen, Field sales, Reports) live in src/og (imported as @og)
// and run on the shared rules in ../shared (@shared), which the phone app uses too. Their stylesheet is scoped
// under .og so it can't restyle the books screens (vouchers, ledgers, Day Book…), and the books' stylesheet skips .og.
const og = fileURLToPath(new URL('./src/og', import.meta.url));
const shared = fileURLToPath(new URL('../shared', import.meta.url));
const scopeOg = prefixer({
  prefix: '.og',
  includeFiles: [/[\\/]src[\\/]og[\\/]styles\.css$/],
  transform(prefix, selector, prefixed) {
    if (selector.startsWith(':root')) return selector.replace(':root', prefix);
    if (selector === 'html' || selector === 'body') return prefix;
    if (selector.startsWith('[data-theme')) return prefix + selector;
    return prefixed;
  },
});

// …and the other way round: the books' rules (src/styles.css) skip anything inside .og, so a shared class name
// (.steps, .chips, .card, button, input…) never restyles a business screen.
const keepBooksOut = () => ({
  postcssPlugin: 'keep-books-out-of-og',
  Rule(rule, { result }) {
    if (!/web[\\/]src[\\/]styles\.css$/.test(result.opts.from || '') || rule.__kk) return;
    if (rule.parent?.type === 'atrule' && /keyframes/i.test(rule.parent.name)) return;
    rule.selectors = rule.selectors.map((sel) => {
      const t = sel.trim();
      if (/^(:root|html|body|#root|\*|html, body)$/.test(t) || t.startsWith('.og') || t.startsWith('#og-portal')) return sel;
      const pseudo = t.match(/::?(before|after|placeholder|selection|-webkit-[\w-]+)$/);
      return pseudo ? t.slice(0, pseudo.index) + ':not(.og *)' + pseudo[0] : t + ':not(.og *)';
    });
    rule.__kk = true;
  },
});
keepBooksOut.postcss = true;

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: './',
  resolve: {
    alias: { '@og': og, '@shared': shared },
    dedupe: ['react', 'react-dom', 'nepali-date-converter', 'jspdf', 'jspdf-autotable', 'xlsx'],
  },
  css: { postcss: { plugins: [scopeOg, keepBooksOut()] } },
  build: {
    outDir: mode === 'demo' ? 'dist-web' : 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
  server: { port: 5173, strictPort: true, fs: { allow: ['..'] } },
}));
